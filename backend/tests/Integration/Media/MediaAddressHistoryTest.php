<?php

declare(strict_types=1);

namespace App\Tests\Integration\Media;

use App\Core\Media\Application\ImageConversion;
use App\Core\Media\Application\MediaWriteLock;
use App\Core\Media\Application\RegenerateImage;
use App\Core\Media\Domain\MediaAsset;
use App\Core\Media\Infrastructure\DoctrineMediaAdmin;
use App\Core\Media\Infrastructure\DoctrineMediaDelivery;
use App\Core\Media\Infrastructure\DoctrineMediaPublication;
use App\Core\Media\Infrastructure\DoctrineMediaRelease;
use App\Core\Media\Infrastructure\GdConversion;
use App\Core\Media\Infrastructure\MediaRecords;
use App\Core\Media\Infrastructure\MediaRegenerator;
use App\Core\Media\Infrastructure\ReleaseName;
use App\Core\Media\Infrastructure\VerifiedMediaFiles;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Transaction;
use App\Tests\Support\MediaLockFixture;
use App\Tests\Support\MediaNames;
use App\Tests\Support\StorageRecords;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\DataProvider;
use Psr\Log\NullLogger;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Filesystem\Filesystem;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\Messenger\Envelope;
use Symfony\Component\Messenger\MessageBusInterface;
use Symfony\Component\Security\Core\Authorization\AuthorizationCheckerInterface;
use Symfony\Component\Uid\Uuid;

/**
 * Every address that was ever public, after every step of every history (#2598). While the picture is released it
 * answers 200, or moves once to an address that does; while it is withdrawn it answers 404. An address never moves to
 * a file that is not public.
 *
 * By default every history of three steps and the histories of four in {@see FOUND} run, for a picture never released and
 * from the state before the update.
 * The whole table of four steps, 625 histories for each writer and state, runs with `MEDIA_HISTORY_STEPS=4`; run it after a change to the release or delivery of
 * images. It takes minutes, so it is no part of a pipeline.
 */
final class MediaAddressHistoryTest extends KernelTestCase
{
    private const array STEPS = ['release', 'regenerate', 'replace', 'rename', 'withdraw'];

    /**
     * Histories of four steps that answered 404 while the picture was released, one for each way there. All of them have
     * a shorter form in the table of three; these add the step the review asked for or one state more.
     */
    private const array FOUND = [
        // The reported one, to the revocation: the `v1` address while only the replaced `v2` file was kept.
        ['release', 'regenerate', 'replace', 'withdraw'],
        // The `v1` address of a file that was withdrawn, after a replacement and a new release.
        ['release', 'replace', 'withdraw', 'release'],
        // The same for a file whose `v2` previews were the first ones public.
        ['regenerate', 'replace', 'withdraw', 'release'],
        // The address of a file that itself came from a replacement.
        ['replace', 'replace', 'withdraw', 'release'],
        // That again after a rename and with a third file: the lost address belongs to the second replacement.
        ['rename', 'replace', 'withdraw', 'replace'],
    ];

    private string $storage = '';

    private ?ImageConversion $conversion = null;

    /** @var list<RegenerateImage> */
    private array $messages = [];

    protected function setUp(): void
    {
        self::bootKernel();
        $this->storage = MediaLockFixture::createDirectory();
    }

    protected function tearDown(): void
    {
        try {
            new Filesystem()->remove($this->storage);
        } finally {
            $this->messages = [];
            $this->conversion = null;
            parent::tearDown();
        }
    }

    /**
     * Both writers of a release: the library, and the publication of a page. Each runs every history for a picture never
     * released, and for one of the two states an installation of v3.8.0 brings along; the writers share what reads the
     * old evidence, so each state is run once and the class stays short.
     *
     * @return iterable<string, array{string, string}>
     */
    public static function writers(): iterable
    {
        yield 'single release' => ['single', 'released before the update'];

        yield 'release with a publication' => ['publication', 'withdrawn before the update'];
    }

    #[DataProvider('writers')]
    public function testEveryFormerAddressAnswersInEveryHistory(string $writer, string $before): void
    {
        $asked = getenv('MEDIA_HISTORY_STEPS');
        $steps = false === $asked ? 3 : (int) $asked;
        $histories = [[]];

        for ($length = 0; $length < $steps; ++$length) {
            $histories = array_merge(...array_map(static fn (array $history): array => array_map(static fn (string $step): array => [...$history, $step], self::STEPS), $histories));
        }
        $failures = [];

        foreach (['never released', $before] as $start) {
            foreach (4 === $steps ? $histories : [...$histories, ...self::FOUND] as $history) {
                $failures += $this->walk($history, $writer, $start);
                $this->entities()->clear();
            }
        }
        self::assertSame([], array_slice($failures, 0, 10, true), count($failures) . ' histories answer wrongly.');
    }

    /** A medium released before the list existed gets it with its next decision, from what is still stored. */
    public function testEvidenceWithoutTheListGainsTheProfilesItStillHolds(): void
    {
        $before = ['decision' => [], 'grant' => [], 'replaced' => ['v2-a' => []]];
        $withdrawn = MediaAsset::releaseRecord($before, 'v2-b', null, []);
        self::assertSame(['v2-b', 'v2-a'], $withdrawn['published']);
        self::assertArrayNotHasKey('replaced', $withdrawn);
        self::assertSame(['v2-b', 'v2-a', 'v2-c'], MediaAsset::releaseRecord($withdrawn, null, 'v2-c', [])['published']);

        // Withdrawn before the list existed: only the grant still names the file, not which encoding was public.
        $grant = ['grant' => ['policy' => 'verified-image-v1', 'sourceHash' => 'h']];
        self::assertSame(['v1-h', 'v2-h', 'v2-c'], MediaAsset::releaseRecord($grant, null, 'v2-c', [])['published']);
        $document = ['grant' => ['policy' => 'verified-document-v1', 'sourceHash' => 'h']];
        self::assertSame(['d1-h'], MediaAsset::releaseRecord($document, null, 'd1-h', [])['published']);
    }

    /**
     * @param list<string> $history
     *
     * @return array<string, string> empty, or the history and what went wrong first
     */
    private function walk(array $history, string $writer, string $start): array
    {
        $id = $this->legacyImage();

        /** @var array<string, array{string, int}> $addresses every address that was ever public: its profile and width */
        $addresses = [];

        /** @var array<string, true> $approved the files released since the last withdrawal */
        $approved = [];

        if ('never released' !== $start) {
            $this->releaseAsBefore($id, 'withdrawn before the update' === $start);
            $hash = $this->asset($id)->hash;
            $addresses[\App\Core\Media\Domain\MediaAddress::image($id, 'v1-' . $hash, null, 8)] = ['v1-' . $hash, 8];

            if ('released before the update' === $start) {
                $approved[$hash] = true;
            }
        }

        foreach ($history as $number => $step) {
            $this->step($step, $id, $number, $writer);
            $asset = $this->asset($id);
            $released = $asset->releasedProfile;

            if (null === $released) {
                $approved = [];
            } else {
                $approved[substr($released, 3)] = true;

                foreach ($asset->releasedVariants ?? [] as $variant) {
                    $addresses[\App\Core\Media\Domain\MediaAddress::image($id, $released, $asset->publicName, $variant['width'])] = [$released, $variant['width']];
                }
            }

            foreach ($addresses as $address => [$profile, $width]) {
                $wrong = $this->ask($asset, $address, $profile, $width, $approved);

                if (null !== $wrong) {
                    return [$start . ': ' . implode(' > ', array_slice($history, 0, $number + 1)) => substr($profile, 0, 9) . ': ' . $wrong];
                }
            }
        }

        return [];
    }

    /** @param array<string, true> $approved */
    private function ask(MediaAsset $asset, string $address, string $profile, int $width, array $approved): ?string
    {
        $delivery = new DoctrineMediaDelivery($this->entities(), new VerifiedMediaFiles($this->storage));

        try {
            $file = $delivery->preview($asset->id, $profile, $width, true);
        } catch (NotFoundHttpException) {
            return null === $asset->releasedProfile ? null : '404 while the picture is released';
        }

        if (null === $asset->releasedProfile) {
            return 'answered while the picture is withdrawn';
        }
        $target = (string) $file->address;

        if (1 !== preg_match('~^/media/[^/]+/([^/]+)/(?:[^/]*-)?(\d+)\.webp$~', $target, $found)) {
            return 'no public address';
        }

        if ($target !== $address && $delivery->preview($asset->id, $found[1], (int) $found[2], true)->address !== $target) {
            return 'moves a second time';
        }
        $public = [$asset->releasedProfile => true] + ($asset->releaseEvidence['replaced'] ?? []);
        $hash = substr($profile, 3);
        $expected = isset($approved[$hash]) ? $hash : substr($asset->releasedProfile, 3);

        return isset($public[$found[1]]) && substr($found[1], 3) === $expected ? null : 'answers with a file it must not: ' . substr($found[1], 0, 9);
    }

    private function step(string $step, string $id, int $number, string $writer): void
    {
        $asset = $this->asset($id);

        if ('rename' === $step) {
            new DoctrineMediaAdmin($this->entities(), $this->lock(), [], $this->storage, new NullLogger(), $this->records(), MediaNames::plain())->change($id, ['version' => $asset->version, 'publicName' => 'name-' . $number]);

            return;
        }

        if ('withdraw' === $step) {
            $this->single($id, false);

            return;
        }

        if ('regenerate' === $step) {
            $this->regenerator()->request($id, ['version' => $asset->version]);
            $this->work();
        } elseif ('replace' === $step) {
            $image = imagecreatetruecolor(8, 8);
            self::assertNotFalse($image);
            imagefill($image, 0, 0, 0x102030 * ($number + 1));
            $path = $this->storage . '/incoming.png';
            imagepng($image, $path);
            $this->regenerator()->replace($id, $asset->version, $path, 'png', Uuid::v7()->toRfc4122());
            $this->work();
        }

        if ('single' === $writer) {
            $this->single($id, true);

            return;
        }
        $container = self::getContainer();
        $publication = new DoctrineMediaPublication($this->entities(), new VerifiedMediaFiles($this->storage), $container->get(Clock::class), $container->get(AuthorizationCheckerInterface::class), $container->get(ReleaseName::class), $this->lock(), $this->records());
        $asset = $this->asset($id);
        self::assertSame([], $this->lock()->run(fn (): array => $this->entities()->getConnection()->transactional(fn (): array => $publication->release([$id => $asset->version], 'editor'))));
    }

    private function single(string $id, bool $released): void
    {
        new DoctrineMediaRelease($this->entities(), $this->lock(), new VerifiedMediaFiles($this->storage), self::getContainer()->get(Clock::class), self::getContainer()->get(Transaction::class), $this->records())->change($id, ['version' => $this->asset($id)->version, 'released' => $released], 'editor');
    }

    /**
     * Released, and withdrawn again if asked, with the evidence as v3.8.0 stored it: the decision, and the grant of
     * the last release that names the file, without a list of profiles.
     */
    private function releaseAsBefore(string $id, bool $withdrawn): void
    {
        $this->single($id, true);
        $hash = $this->asset($id)->hash;
        $evidence = static fn (string $kind): array => ['schema' => 1, 'policy' => 'verified-image-v1', 'kind' => $kind, 'actor' => 'editor', 'sourceHash' => $hash, 'approval' => 'explicit-admin-action'];

        if ($withdrawn) {
            $this->single($id, false);
        }
        $this->entities()->getClassMetadata(MediaAsset::class)->setFieldValue($asset = $this->asset($id), 'releaseEvidence', ['decision' => $evidence($withdrawn ? 'revoke' : 'release'), 'grant' => $evidence('release')]);
        // Doctrine writes the change; the entity has no way back to the old form.
        $this->entities()->flush();
        self::assertArrayNotHasKey('published', (array) $asset->releaseEvidence);
    }

    /** A picture as the upgrade finds it: the `v1` profile, never released. */
    private function legacyImage(): string
    {
        $id = Uuid::v7()->toRfc4122();
        $original = (string) file_get_contents(dirname(__DIR__, 2) . '/Fixtures/media/polyglot.png');
        $hash = hash('sha256', $original);
        $directory = $this->storage . '/public/' . $id . '/v1-' . $hash;
        new Filesystem()->mkdir([$directory, $this->storage . '/private/' . $id]);
        file_put_contents($this->storage . '/private/' . $id . '/original', $original);
        $image = imagecreatefromstring($original);
        self::assertNotFalse($image);
        imagewebp($image, $directory . '/8.webp', 65);
        $asset = new MediaAsset($id, $hash);
        $asset->alt = ['en' => 'A picture'];
        $asset->originalBytes = strlen($original);
        $asset->mime = 'image/png';
        $asset->width = 8;
        $asset->height = 8;
        $asset->addVariant(8, 8, (int) filesize($directory . '/8.webp'));
        $asset->markReady();
        $this->entities()->persist($asset);
        $this->entities()->flush();

        return $id;
    }

    private function regenerator(): MediaRegenerator
    {
        $bus = self::createStub(MessageBusInterface::class);
        $bus->method('dispatch')->willReturnCallback(function (object $message): Envelope {
            self::assertInstanceOf(RegenerateImage::class, $message);
            $this->messages[] = $message;

            return new Envelope($message);
        });

        return new MediaRegenerator($this->entities(), $bus, $this->conversion(), $this->lock(), new VerifiedMediaFiles($this->storage), $this->storage, self::getContainer()->get(Clock::class));
    }

    /**
     * The real conversion starts a PHP process of its own. It runs once for each file here; every further history gets
     * a copy of those previews, which is byte for byte what the converter would write again.
     */
    private function conversion(): ImageConversion
    {
        return $this->conversion ??= new class($this->storage . '/converted') implements ImageConversion {
            /** @var array<string, list<array{width: int, height: int, bytes: int}>> */
            private array $done = [];

            public function __construct(private readonly string $cache)
            {
            }

            public function convert(string $input, string $work): array
            {
                $key = (string) hash_file('sha256', $input);
                $directory = $this->cache . '/' . $key;

                if (!isset($this->done[$key])) {
                    new Filesystem()->mkdir($directory);
                    $this->done[$key] = new GdConversion()->convert($input, $directory);
                }

                foreach ($this->done[$key] as $variant) {
                    new Filesystem()->copy($directory . '/' . $variant['width'] . '.webp', $work . '/' . $variant['width'] . '.webp');
                }

                return $this->done[$key];
            }
        };
    }

    private function work(): void
    {
        $message = array_pop($this->messages);
        self::assertNotNull($message);
        $this->regenerator()($message);
        self::assertSame('succeeded', $this->asset($message->id)->regeneration['status'] ?? null);
    }

    private function asset(string $id): MediaAsset
    {
        $asset = $this->entities()->find(MediaAsset::class, $id);
        self::assertNotNull($asset);
        $this->entities()->refresh($asset);

        return $asset;
    }

    private function entities(): EntityManagerInterface
    {
        return self::getContainer()->get(EntityManagerInterface::class);
    }

    private function lock(): MediaWriteLock
    {
        return new MediaWriteLock($this->storage);
    }

    private function records(): MediaRecords
    {
        return StorageRecords::at($this->entities(), $this->storage);
    }
}
