<?php

declare(strict_types=1);

namespace App\Tests\Integration\Media;

use App\Core\Media\Application\ImageConversion;
use App\Core\Media\Application\ImageLimits;
use App\Core\Media\Application\MediaWriteLock;
use App\Core\Media\Application\RegenerateImage;
use App\Core\Media\Domain\MediaAsset;
use App\Core\Media\Domain\MediaFolder;
use App\Core\Media\Infrastructure\DoctrineMediaAdmin;
use App\Core\Media\Infrastructure\DoctrineMediaDelivery;
use App\Core\Media\Infrastructure\DoctrineMediaRelease;
use App\Core\Media\Infrastructure\GdConversion;
use App\Core\Media\Infrastructure\MediaRegenerator;
use App\Core\Media\Infrastructure\VerifiedMediaFiles;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Rejected;
use App\Tests\Support\FixedClock;
use App\Tests\Support\MediaLockFixture;
use App\Tests\Support\StorageRecords;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\TestWith;
use Psr\Log\NullLogger;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Filesystem\Filesystem;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Lock\Store\FlockStore;
use Symfony\Component\Messenger\Envelope;
use Symfony\Component\Messenger\MessageBusInterface;
use Symfony\Component\Uid\Uuid;

final class MediaRegenerationTest extends KernelTestCase
{
    private string $storage = '';
    private ?MediaAsset $currentAsset = null;
    private ?EntityManagerInterface $entityManager = null;
    private ?MediaWriteLock $writeLock = null;
    private ?VerifiedMediaFiles $verifiedFiles = null;

    /** @var list<RegenerateImage> */
    private array $messages = [];

    protected function setUp(): void
    {
        self::bootKernel();
        $this->entityManager = self::getContainer()->get(EntityManagerInterface::class);
        $this->storage = MediaLockFixture::createDirectory();
        $this->writeLock = new MediaWriteLock($this->storage);
        $this->verifiedFiles = new VerifiedMediaFiles($this->storage);
        $id = Uuid::v7()->toRfc4122();
        $original = (string) file_get_contents(dirname(__DIR__, 2) . '/Fixtures/media/polyglot.png');
        $hash = hash('sha256', $original);
        $directory = $this->storage . '/public/' . $id . '/v1-' . $hash;
        new Filesystem()->mkdir([$directory, $this->storage . '/private/' . $id]);
        file_put_contents($this->storage . '/private/' . $id . '/original', $original);
        $image = imagecreatefromstring($original);
        self::assertNotFalse($image);
        imagewebp($image, $directory . '/8.webp', 65);
        $this->currentAsset = new MediaAsset($id, $hash);
        $this->asset()->filename = 'retained.png';
        $this->asset()->title = ['en' => 'Retained', 'de' => 'Unverändert'];
        $this->asset()->alt = ['en' => 'Original description'];
        $this->asset()->caption = ['pl' => 'Opis'];
        $this->asset()->key = 'retained-image';
        $this->asset()->originalBytes = strlen($original);
        $this->asset()->mime = 'image/png';
        $this->asset()->width = 8;
        $this->asset()->height = 8;
        $this->asset()->addVariant(8, 8, (int) filesize($directory . '/8.webp'));
        $this->asset()->markReady();
        $this->entities()->persist($this->asset());
        $this->entities()->flush();
    }

    protected function tearDown(): void
    {
        try {
            new Filesystem()->remove($this->storage);
        } finally {
            // PHPUnit retains the test instances: release their entity managers and managed fixtures explicitly.
            $this->entityManager?->clear();
            $this->entityManager = null;
            $this->currentAsset = null;
            $this->writeLock = null;
            $this->verifiedFiles = null;
            $this->messages = [];
            parent::tearDown();
            gc_collect_cycles();
        }
    }

    public function testRetainedV1StaysUsableThroughQueueAndProcessingAndReleaseRemainsExplicit(): void
    {
        $this->release()->change($this->asset()->id, ['version' => 1, 'released' => true], 'editor');
        $before = $this->asset()->toItem();
        $oldPath = $this->files()->path($this->asset()->id, $this->asset()->hash, 8);
        $oldHash = hash_file('sha256', $oldPath);
        $grant = [$this->asset()->releasedProfile, $this->asset()->releasedVariants, $this->asset()->releaseEvidence, $this->asset()->releaseRevision];
        $pipeline = $this->pipeline($this->conversion(function (): void {
            self::assertSame('processing', $this->asset()->regeneration['status'] ?? null);
            self::assertSame('ready', $this->asset()->status);
            $delivery = new DoctrineMediaDelivery($this->entities(), $this->files());
            self::assertSame($delivery->preview($this->asset()->id, 'v1-' . $this->asset()->hash, 8, false)->path, $delivery->preview($this->asset()->id, 'v1-' . $this->asset()->hash, 8, true)->path);
            self::assertDirectoryDoesNotExist($this->storage . '/public/' . $this->asset()->id . '/v2-' . $this->asset()->hash);
        }));
        $queued = $pipeline->request($this->asset()->id, ['version' => 2]);
        self::assertSame('ready', $queued['status']);
        self::assertSame(['status' => 'queued', 'attempts' => 0, 'error' => null, 'retryAt' => self::getContainer()->get(Clock::class)->now()->getTimestamp() + 300], $queued['regeneration']);
        self::assertSame($before['variants'], $queued['variants']);
        $pipeline($this->messages[0]);
        $after = $this->asset()->toItem();
        self::assertSame(['status' => 'succeeded', 'attempts' => 1, 'error' => null, 'retryAt' => self::getContainer()->get(Clock::class)->now()->getTimestamp() + 300], $after['regeneration']);
        self::assertFalse($after['releaseCurrent']);
        self::assertSame($grant, [$this->asset()->releasedProfile, $this->asset()->releasedVariants, $this->asset()->releaseEvidence, $this->asset()->releaseRevision]);
        self::assertSame($oldHash, hash_file('sha256', $oldPath));
        self::assertSame($this->asset()->hash, hash_file('sha256', $this->files()->path($this->asset()->id, $this->asset()->hash)));

        foreach (['id', 'key', 'folderId', 'title', 'alt', 'caption', 'filename', 'originalBytes', 'mime', 'uploadedAt', 'publicUrl'] as $field) {
            self::assertSame($before[$field], $after[$field]);
        }
        self::assertStringContainsString('/preview/v2-', $after['variants'][0]['url']);
        $this->release()->change($this->asset()->id, ['version' => $after['version'], 'released' => true], 'editor');
        self::assertTrue($this->asset()->toItem()['releaseCurrent']);
    }

    #[DataProvider('raceCases')]
    public function testActivationPreservesEveryConcurrentWriter(string $race): void
    {
        $this->release()->change($this->asset()->id, ['version' => 1, 'released' => true], 'editor');
        $next = null;
        $pipeline = $this->pipeline($this->conversion(function () use ($race, &$next): void {
            if ('metadata' === $race) {
                $folder = new MediaFolder(Uuid::v7()->toRfc4122(), null, 'Moved during conversion', new \DateTimeImmutable());
                $this->entities()->persist($folder);
                $this->entities()->flush();
                $this->admin()->change($this->asset()->id, ['version' => $this->asset()->version, 'title' => (object) ['en' => 'Concurrent title'], 'folderId' => $folder->id]);
            } elseif ('trash' === $race) {
                $this->admin()->change($this->asset()->id, null, $this->asset()->version, action: 'trash');
            } elseif ('delete' === $race) {
                $this->admin()->change($this->asset()->id, null, $this->asset()->version, action: 'trash');
                $this->admin()->change($this->asset()->id, null, $this->asset()->version);
            } elseif ('supersede' === $race) {
                self::assertNotNull($this->asset()->regeneration);
                $this->asset()->failRegeneration($this->asset()->regeneration['generation'], 'conversion_failed', false);
                $this->entities()->flush();
                $next = $this->pipeline()->request($this->asset()->id, ['version' => $this->asset()->version]);
            } else {
                $this->release()->change($this->asset()->id, ['version' => $this->asset()->version, 'released' => 'release' === $race], 'other-editor');
            }
        }));
        $pipeline->request($this->asset()->id, ['version' => $this->asset()->version]);
        $pipeline($this->messages[0]);

        if ('delete' === $race) {
            self::assertSame(0, $this->entities()->getRepository(MediaAsset::class)->count(['id' => $this->asset()->id]));
            self::assertDirectoryDoesNotExist($this->storage . '/public/' . $this->asset()->id);
            self::assertDirectoryDoesNotExist($this->storage . '/private/' . $this->asset()->id);

            return;
        }

        if ('supersede' === $race) {
            self::assertSame($next, $this->asset()->toItem());
            self::assertSame('v1-' . $this->asset()->hash, $this->asset()->profile());
            $this->pipeline()($this->messages[0]);
            self::assertSame($next, $this->asset()->toItem());
            $this->pipeline()($this->messages[1]);
        }
        self::assertSame('succeeded', $this->asset()->regeneration['status'] ?? null);

        if ('metadata' === $race) {
            self::assertSame(['en' => 'Concurrent title', 'de' => 'Unverändert'], $this->asset()->title);
            self::assertSame('Moved during conversion', $this->asset()->folder?->name);
        }
        self::assertSame(in_array($race, ['revoke', 'trash'], true) ? null : 'v1-' . $this->asset()->hash, $this->asset()->releasedProfile);
        self::assertSame('v2-' . $this->asset()->hash, $this->asset()->profile());
    }

    public function testWithdrawalDuringReplacementSurvivesActivation(): void
    {
        $asset = $this->asset();
        $this->release()->change($asset->id, ['version' => 1, 'released' => true], 'editor');
        $pipeline = $this->pipeline($this->conversion(function () use ($asset): void {
            $this->release()->change($asset->id, ['version' => $asset->version, 'released' => false], 'reviewer');
        }));
        $pipeline->replace($asset->id, $asset->version, $this->files()->path($asset->id, $asset->hash), 'png', 'withdraw');
        $pipeline($this->messages[0]);
        self::assertSame('succeeded', $asset->regeneration['status'] ?? null);
        self::assertSame(2, $asset->releaseRevision);
        self::assertNull($asset->releasedProfile);
        self::assertNull($asset->releasedVariants);
    }

    public function testRetryCannotRenewApprovalAfterWithdrawalAndReleaseOfTheSameProfile(): void
    {
        $asset = $this->asset();
        $this->release()->change($asset->id, ['version' => 1, 'released' => true], 'editor');
        $pipeline = $this->pipeline($this->conversion(static function (): never {
            throw new \RuntimeException('Conversion interrupted.');
        }));
        $pipeline->replace($asset->id, $asset->version, $this->files()->path($asset->id, $asset->hash), 'png', 'retry');
        $pipeline->processSynchronously($this->messages[0]);
        self::assertSame('failed', $asset->regeneration['status'] ?? null);
        $this->release()->change($asset->id, ['version' => $asset->version, 'released' => false], 'reviewer');
        $this->release()->change($asset->id, ['version' => $asset->version, 'released' => true], 'reviewer');
        $retry = $this->pipeline();
        $retry->request($asset->id, ['version' => $asset->version]);
        $retry($this->messages[1]);
        self::assertSame('succeeded', $asset->regeneration['status'] ?? null);
        self::assertSame('v2-' . $asset->hash, $asset->profile());
        self::assertSame('v1-' . $asset->hash, $asset->releasedProfile);
        self::assertSame(3, $asset->releaseRevision);
    }

    public function testReplacementCompletionAfterTrashCannotRepublish(): void
    {
        $this->release()->change($this->asset()->id, ['version' => 1, 'released' => true], 'editor');
        $pipeline = $this->pipeline($this->conversion(function (): void {
            $this->admin()->change($this->asset()->id, null, $this->asset()->version, action: 'trash');
        }));
        $pipeline->replace($this->asset()->id, $this->asset()->version, $this->files()->path($this->asset()->id, $this->asset()->hash), 'png', '1816-replace-canary');
        $pipeline($this->messages[0]);
        self::assertTrue($this->asset()->trashed);
        self::assertNull($this->asset()->releasedProfile);
        self::assertSame('succeeded', $this->asset()->regeneration['status'] ?? null);
        $item = $this->asset()->toItem();
        self::assertSame(['/api/admin/media/' . $this->asset()->id . '/preview/v2-' . $this->asset()->hash . '/8.webp'], array_column($item['variants'], 'url'));
        self::assertNull($item['publicUrl']);
        self::assertFileExists($this->files()->path($this->asset()->id, $this->asset()->hash));
    }

    /** @return iterable<string, array{string}> */
    public static function raceCases(): iterable
    {
        foreach (['metadata', 'release', 'revoke', 'trash', 'delete', 'supersede'] as $race) {
            yield $race => [$race];
        }
    }

    #[DataProvider('originalFailures')]
    public function testOriginalFailuresPreserveUsablePreviews(string $failure, string $code): void
    {
        $before = $this->asset()->variants;
        $original = $this->files()->path($this->asset()->id, $this->asset()->hash);

        if ('missing' === $failure) {
            unlink($original);
        } else {
            file_put_contents($original, 'changed original');
        }
        $pipeline = $this->pipeline();
        $pipeline->request($this->asset()->id, ['version' => 1]);
        $pipeline($this->messages[0]);
        self::assertSame('ready', $this->asset()->status);
        self::assertSame($before, $this->asset()->variants);
        self::assertSame(['status' => 'failed', 'attempts' => 1, 'error' => $code, 'retryAt' => self::getContainer()->get(Clock::class)->now()->getTimestamp() + 300], $this->asset()->toItem()['regeneration']);
        self::assertCount(1, $this->messages);
    }

    /** @return iterable<string, array{string, string}> */
    public static function originalFailures(): iterable
    {
        yield 'missing' => ['missing', 'original_missing'];

        yield 'changed' => ['changed', 'original_changed'];
    }

    public function testRetryIsBoundedAndDuplicateCompletionCannotReplaceNewerState(): void
    {
        $pipeline = $this->pipeline($this->conversion(static function (): never {
            throw new \RuntimeException('private converter diagnostic');
        }));
        $before = $this->asset()->variants;
        $pipeline->request($this->asset()->id, ['version' => 1]);

        for ($attempt = 1; $attempt <= 3; ++$attempt) {
            $pipeline($this->messages[$attempt - 1]);
            self::assertSame($attempt, $this->asset()->regeneration['attempts'] ?? null);
            self::assertSame($attempt < 3 ? 'queued' : 'failed', $this->asset()->regeneration['status'] ?? null);
            self::assertSame($before, $this->asset()->variants);
            self::assertSame('ready', $this->asset()->status);
        }
        self::assertCount(3, $this->messages);
        $failed = $this->asset()->toItem();
        $pipeline($this->messages[0]);
        self::assertSame($failed, $this->asset()->toItem());
        $this->pipeline()->request($this->asset()->id, ['version' => $this->asset()->version]);
        $this->pipeline()($this->messages[3]);
        $ready = $this->asset()->toItem();
        $pipeline($this->messages[0]);
        self::assertSame($ready, $this->asset()->toItem());
        self::assertNotNull($ready['regeneration']);
        self::assertSame('succeeded', $ready['regeneration']['status']);
    }

    public function testRepeatedV2NeverOverwritesAnImmutableProfileAndConflictRetainsRelease(): void
    {
        $pipeline = $this->pipeline();
        $pipeline->request($this->asset()->id, ['version' => 1]);
        $pipeline($this->messages[0]);
        $this->release()->change($this->asset()->id, ['version' => $this->asset()->version, 'released' => true], 'editor');
        $path = $this->files()->path($this->asset()->id, $this->asset()->hash, 8, 'v2-' . $this->asset()->hash);
        $hash = hash_file('sha256', $path);
        $pipeline->request($this->asset()->id, ['version' => $this->asset()->version]);
        $pipeline($this->messages[1]);
        self::assertSame('succeeded', $this->asset()->regeneration['status'] ?? null);
        self::assertSame($hash, hash_file('sha256', $path));
        $different = $this->pipeline(new class() implements ImageConversion {
            public function convert(string $input, string $work): array
            {
                $variants = new GdConversion()->convert($input, $work);
                $image = imagecreatetruecolor(8, 8);

                if (false === $image) {
                    throw new \RuntimeException();
                }
                imagefill($image, 0, 0, 16711680);
                imagewebp($image, $work . '/8.webp', 80);
                clearstatcache(true, $work . '/8.webp');

                if (!isset($variants[0])) {
                    throw new \RuntimeException('Missing converted variant.');
                }
                $variants[0]['bytes'] = (int) filesize($work . '/8.webp');

                return $variants;
            }
        });
        $different->request($this->asset()->id, ['version' => $this->asset()->version]);
        $different($this->messages[2]);
        self::assertSame('profile_conflict', $this->asset()->regeneration['error'] ?? null);
        self::assertSame('failed', $this->asset()->regeneration['status'] ?? null);
        self::assertSame($hash, hash_file('sha256', $path));
        self::assertTrue($this->asset()->toItem()['releaseCurrent']);
    }

    public function testCurrentVersionCannotQueueUnboundedCompetingWork(): void
    {
        $pipeline = $this->pipeline();
        $pipeline->request($this->asset()->id, ['version' => 1]);

        try {
            $pipeline->request($this->asset()->id, ['version' => $this->asset()->version]);
            self::fail('A second pending generation was accepted.');
        } catch (Rejected) {
            self::assertCount(1, $this->messages);
            self::assertSame(0, $this->asset()->regeneration['attempts'] ?? null);
        }
    }

    public function testFailedInitialDispatchRollsBackTheNewGenerationAndKeepsTheVersionUsable(): void
    {
        $before = $this->asset()->toItem();
        $bus = self::createStub(MessageBusInterface::class);
        $bus->method('dispatch')->willThrowException(new \RuntimeException('Injected initial dispatch failure.'));

        try {
            $this->pipeline(bus: $bus)->request($this->asset()->id, ['version' => 1]);
            self::fail('A failed initial dispatch was accepted.');
        } catch (\RuntimeException $error) {
            self::assertSame('Injected initial dispatch failure.', $error->getMessage());
        }
        $this->entities()->refresh($this->asset());
        self::assertSame($before, $this->asset()->toItem());
        self::assertSame($this->asset()->hash, hash_file('sha256', $this->files()->path($this->asset()->id, $this->asset()->hash)));
        $this->pipeline()->request($this->asset()->id, ['version' => 1]);
        self::assertSame('queued', $this->asset()->regeneration['status'] ?? null);
    }

    #[TestWith([false])]
    #[TestWith([true])]
    public function testExpiredQueuedOrProcessingGenerationCanBeReplacedAndOldWorkersAreFenced(bool $replace): void
    {
        $asset = $this->asset();

        if ($replace) {
            $this->release()->change($asset->id, ['version' => $asset->version, 'released' => true], 'editor');
        }

        foreach ([false, true] as $claimed) {
            $pipeline = $this->pipeline();
            $expected = $asset->hash;

            if ($replace) {
                $path = $this->storage . '/replacement.png';
                $image = imagecreatetruecolor(8, 8);
                self::assertNotFalse($image);
                imagefill($image, 0, 0, $claimed ? 255 : 16711680);
                imagepng($image, $path);
                $expected = hash_file('sha256', $path);
                self::assertNotSame($asset->hash, $expected);
                $pipeline->replace($asset->id, $asset->version, $path, 'png', 'replacement');
            } else {
                $pipeline->request($asset->id, ['version' => $asset->version]);
            }
            $submission = $asset->regeneration['replacement'] ?? null;
            $job = end($this->messages);
            self::assertInstanceOf(RegenerateImage::class, $job);

            if ($claimed) {
                $this->asset()->startRegeneration($job->generation, self::getContainer()->get(Clock::class)->now()->getTimestamp());
                $this->entities()->flush();
            }
            $later = $this->pipeline(clock: new FixedClock('2031-03-04 10:10:00'));
            $later->request($this->asset()->id, ['version' => $this->asset()->version]);
            $replacement = $this->asset()->toItem();
            $pipeline($job);
            self::assertSame($replacement, $this->asset()->toItem());
            $newJob = end($this->messages);
            self::assertInstanceOf(RegenerateImage::class, $newJob);
            $later($newJob);
            self::assertSame('succeeded', $this->asset()->regeneration['status'] ?? null);
            self::assertSame('ready', $this->asset()->status);
            self::assertSame($expected, $asset->hash);
            self::assertSame($submission, $asset->regeneration['replacement'] ?? null);
        }
    }

    public function testFailedRetryDispatchRollsBackAndRedeliveryRecoversWithoutLosingOldBytes(): void
    {
        $dispatches = 0;
        $bus = self::createStub(MessageBusInterface::class);
        $bus->method('dispatch')->willReturnCallback(static function (object $message) use (&$dispatches): Envelope {
            if (2 === ++$dispatches) {
                throw new \RuntimeException('Injected transport failure.');
            }

            return new Envelope($message);
        });
        $pipeline = $this->pipeline($this->conversion(static function (): never {
            throw new \RuntimeException('Injected converter failure.');
        }), bus: $bus);
        $before = $this->asset()->variants;
        $pipeline->request($this->asset()->id, ['version' => 1]);
        self::assertNotNull($this->asset()->regeneration);
        $message = new RegenerateImage($this->asset()->id, $this->asset()->regeneration['generation']);

        try {
            $pipeline($message);
            self::fail('The transport outage was hidden.');
        } catch (\RuntimeException $error) {
            self::assertSame('Injected transport failure.', $error->getMessage());
        }
        $this->entities()->refresh($this->asset());
        self::assertSame('processing', $this->asset()->regeneration['status'] ?? null);
        self::assertSame(1, $this->asset()->regeneration['attempts'] ?? null);
        self::assertSame($before, $this->asset()->variants);
        $this->pipeline()($message);
        self::assertSame('succeeded', $this->asset()->regeneration['status'] ?? null);
        self::assertSame(2, $this->asset()->regeneration['attempts'] ?? null);
    }

    public function testPersistenceOutageBeforeClaimLeavesOldBytesAndTheQueuedGenerationRecoverable(): void
    {
        $pipeline = $this->pipeline();
        $queued = $pipeline->request($this->asset()->id, ['version' => 1]);
        $broken = self::createStub(EntityManagerInterface::class);
        $broken->method('getRepository')->willThrowException(new \RuntimeException('Injected persistence outage.'));
        $broken->method('getConnection')->willThrowException(new \RuntimeException('Injected persistence outage.'));
        $unavailable = new MediaRegenerator($broken, self::createStub(MessageBusInterface::class), new GdConversion(), $this->lock(), $this->files(), $this->storage, self::getContainer()->get(Clock::class));

        try {
            $unavailable($this->messages[0]);
            self::fail('The persistence outage was hidden.');
        } catch (\RuntimeException $error) {
            self::assertSame('Injected persistence outage.', $error->getMessage());
        }
        self::assertSame($queued, $this->asset()->toItem());
        self::assertSame('ready', $this->asset()->status);
        self::assertFileExists($this->files()->path($this->asset()->id, $this->asset()->hash, 8));
        $pipeline($this->messages[0]);
        self::assertSame('succeeded', $this->asset()->regeneration['status'] ?? null);
    }

    #[DataProvider('invalidStages')]
    public function testIncompleteOrInvalidStagingNeverActivates(string $fault): void
    {
        $before = $this->asset()->variants;
        $converter = new readonly class($fault) implements ImageConversion {
            public function __construct(private string $fault)
            {
            }
            public function convert(string $input, string $work): array
            {
                $variants = new GdConversion()->convert($input, $work);

                if (!isset($variants[0])) {
                    throw new \RuntimeException('Missing fixture variant.');
                }
                match ($this->fault) {
                    'missing'   => unlink($work . '/8.webp'),
                    'extra'     => file_put_contents($work . '/extra.webp', 'not an expected derivative'),
                    'height'    => $variants[0]['height'] = 9,
                    'bytes'     => $variants[0]['bytes'] = 1,
                    'duplicate' => $variants[] = $variants[0],
                    default     => throw new \LogicException('Unknown test fault.'),
                };

                return $variants;
            }
        };
        $pipeline = $this->pipeline($converter);
        $pipeline->request($this->asset()->id, ['version' => 1]);
        $pipeline($this->messages[0]);
        self::assertSame('failed', $this->asset()->regeneration['status'] ?? null);
        self::assertSame('conversion_invalid', $this->asset()->regeneration['error'] ?? null);
        self::assertSame($before, $this->asset()->variants);
        self::assertSame('ready', $this->asset()->status);
        self::assertDirectoryDoesNotExist($this->storage . '/public/' . $this->asset()->id . '/v2-' . $this->asset()->hash);
    }

    /** @return iterable<string, array{string}> */
    public static function invalidStages(): iterable
    {
        foreach (['missing', 'extra', 'height', 'bytes', 'duplicate'] as $fault) {
            yield $fault => [$fault];
        }
    }

    public function testSeparateLockStorageExcludesDuplicateRegenerationUntilConversionCompletes(): void
    {
        $directory = $this->storage . '/locks';
        $this->writeLock = new MediaWriteLock($this->storage, $directory);
        $contender = new LockFactory(new FlockStore($directory))->createLock('media-regenerate-' . $this->asset()->id);
        $converter = $this->conversion(static function () use ($contender): void {
            self::assertFalse($contender->acquire());
        });
        $pipeline = $this->pipeline($converter);
        $pipeline->request($this->asset()->id, ['version' => $this->asset()->version]);
        $pipeline($this->messages[0]);

        self::assertSame('succeeded', $this->asset()->regeneration['status'] ?? null);
        self::assertTrue($contender->acquire());
        $contender->release();
        self::assertFileExists($this->storage . '/private/' . $this->asset()->id . '/original');
    }

    private function pipeline(?ImageConversion $converter = null, int $reserve = ImageLimits::RESERVE, ?Clock $clock = null, ?MessageBusInterface $bus = null): MediaRegenerator
    {
        if (!$bus instanceof MessageBusInterface) {
            $bus = self::createStub(MessageBusInterface::class);
            $bus->method('dispatch')->willReturnCallback(function (object $message): Envelope {
                self::assertInstanceOf(RegenerateImage::class, $message);
                $this->messages[] = $message;

                return new Envelope($message);
            });
        }

        return new MediaRegenerator($this->entities(), $bus, $converter ?? new GdConversion(), $this->lock(), $this->files(), $this->storage, $clock ?? self::getContainer()->get(Clock::class), $reserve);
    }

    private function conversion(\Closure $after): ImageConversion
    {
        return new readonly class($after) implements ImageConversion {
            public function __construct(private \Closure $after)
            {
            }
            public function convert(string $input, string $work): array
            {
                $variants = new GdConversion()->convert($input, $work);
                ($this->after)();

                return $variants;
            }
        };
    }

    private function release(): DoctrineMediaRelease
    {
        return new DoctrineMediaRelease($this->entities(), $this->lock(), $this->files(), self::getContainer()->get(Clock::class), self::getContainer()->get(\App\Core\Shared\Application\Transaction::class), StorageRecords::at($this->entities(), $this->storage));
    }

    private function admin(): DoctrineMediaAdmin
    {
        return new DoctrineMediaAdmin($this->entities(), $this->lock(), [], $this->storage, new NullLogger(), StorageRecords::at($this->entities(), $this->storage), \App\Tests\Support\MediaNames::plain());
    }
    private function asset(): MediaAsset
    {
        return $this->currentAsset ?? throw new \LogicException('Test setup is missing.');
    }
    private function entities(): EntityManagerInterface
    {
        return $this->entityManager ?? throw new \LogicException('Test setup is missing.');
    }
    private function lock(): MediaWriteLock
    {
        return $this->writeLock ?? throw new \LogicException('Test setup is missing.');
    }
    private function files(): VerifiedMediaFiles
    {
        return $this->verifiedFiles ?? throw new \LogicException('Test setup is missing.');
    }
}
