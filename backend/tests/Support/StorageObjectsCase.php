<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Core\Contact\Infrastructure\Storage\LocalContactAttachmentFiles;
use App\Core\Fixtures\DemoSet;
use App\Core\Fixtures\QaVolumeMedia;
use App\Core\Fixtures\QaVolumePlan;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Mail\Infrastructure\Persistence\FilesystemMailSnapshotStore;
use App\Core\Mail\Infrastructure\Persistence\LockedMailSnapshotStore;
use App\Core\Media\Application\ImageConversion;
use App\Core\Media\Application\MediaWriteLock;
use App\Core\Media\Application\PublicMediaUses;
use App\Core\Media\Domain\MediaAsset;
use App\Core\Media\Infrastructure\DoctrineMediaAdmin;
use App\Core\Media\Infrastructure\DoctrineReleaseInventory;
use App\Core\Media\Infrastructure\DocumentImport;
use App\Core\Media\Infrastructure\GdConversion;
use App\Core\Media\Infrastructure\MediaPipeline;
use App\Core\Media\Infrastructure\MediaRecords;
use App\Core\Media\Infrastructure\MediaRegenerator;
use App\Core\Media\Infrastructure\VerifiedMediaFiles;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Transaction;
use App\Core\Shared\Application\Trees;
use App\Core\Site\Application\SiteBrandReader;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\Events;
use Doctrine\Persistence\ManagerRegistry;
use PHPUnit\Framework\AssertionFailedError;
use PHPUnit\Framework\Attributes\DataProvider;
use Psr\Log\AbstractLogger;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Filesystem\Filesystem;
use Symfony\Component\HttpKernel\Exception\HttpExceptionInterface;
use Symfony\Component\Messenger\Envelope;
use Symfony\Component\Messenger\MessageBusInterface;

/**
 * The frame of the tables about a foreign object in the storage (#2284, R-95-44): StorageObjectsTest has the operations of the
 * application, ConverterObjectsTest those with the real converter process. It plants every kind of object in every place of an
 * operation. Wanted each time: the outside keeps content, mode and names, nobody waits for ever, nothing new is public, and the
 * operation says that something was wrong.
 *
 * An operation lists its places below the root; the root and the folder above it are added to each. A folder ends with a
 * slash. What stands before a place is the moment: nothing for the beginning, "converted:" after the conversion of an image,
 * "waited:" when the lock for the publication was taken, "started:" when the real converter process begins and "ended:" when it has
 * done its work, while the worker still waits for it.
 * "unread" are the places an operation removes, replaces or lists without reading them; an unreadable entry is no obstacle there.
 *
 * @phpstan-type Operation array{covers: list<string>, places: list<string>, run: \Closure(self): bool, given?: \Closure(self): void, mail?: true, roots?: false, quiet?: array<string, list<PlantedObject>>, unread?: list<string>}
 */
abstract class StorageObjectsCase extends KernelTestCase
{
    protected const string ID = '019a0000-0000-7000-8000-000000000001';
    protected const string DOCUMENT = '019a0000-0000-7000-8000-000000000002';
    protected const string GONE = '019a0000-0000-7000-8000-000000000003';
    protected const string ATTACHMENT = '019a0000-0000-7000-8000-000000000004';
    protected const string NEW = '019a0000-0000-7000-8000-000000000005';
    protected const string INTENT = '019a0000-0000-7000-8000-000000000006';
    protected const string GENERATION = '0123456789abcdef0123456789abcdef';
    protected const string MAIL = 'Message-ID: <' . self::INTENT . "@basic.invalid>\r\nX-Basic-Intent: " . self::INTENT . "\r\n\r\nOriginal";
    protected const array PREVIEW = ['subject' => 'Subject', 'html' => '<p>Original</p>', 'text' => 'Original'];
    protected const string PDF = "%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\nstartxref\n0\n%%EOF\n";

    /** A blocked call ends after this many seconds and counts as a hang. */
    protected const int PATIENCE = 3;

    /** @var list<string> */
    protected array $log = [];
    protected bool $hung = false;
    protected ?\Closure $converted = null;
    protected ?\Closure $waited = null;
    protected bool $planted = false;

    protected bool $hasConverted = false;

    /** @var array{base: string, image: string, replacement: string, hash: string, next: string, variants: list<array{width: int, height: int, bytes: int}>}|null */
    private static ?array $fixture = null;

    public static function tearDownAfterClass(): void
    {
        if (null !== self::$fixture) {
            self::remove(self::$fixture['base']);
            self::$fixture = null;
        }
        parent::tearDownAfterClass();
    }

    protected function setUp(): void
    {
        self::bootKernel();
        self::getContainer()->get(SettingsSeeder::class)->seed();
        // Without restarting the call: a blocked open() then ends, and the handler notes it.
        pcntl_async_signals(true);
        pcntl_signal(\SIGALRM, function (): never {
            $this->hung = true;

            throw new \RuntimeException('It hangs.');
        }, false);
        $this->entities()->getEventManager()->addEventListener([Events::postLoad], $this);

        if (!is_dir(self::fixture()['base'] . '/template-media')) {
            $this->template();
        }
    }

    protected function tearDown(): void
    {
        pcntl_signal(\SIGALRM, \SIG_DFL);
        $this->entities()->getEventManager()->removeEventListener([Events::postLoad], $this);
        parent::tearDown();
    }

    #[DataProvider('names')]
    public function testNothingOutsideTheStorageIsTouched(string $name): void
    {
        $operation = static::operations()[$name];
        $root = isset($operation['mail']) ? 'mail/' : 'media/';
        $this->reset($operation);
        self::assertTrue($operation['run']($this), 'Control: without a foreign object it works. ' . implode(' ', $this->log));
        self::assertSame([], $this->log);
        $gaps = [];
        $cases = 0;

        foreach ([...($operation['roots'] ?? true ? ['../', $root] : []), ...array_map(static fn (string $place): string => preg_replace('/^(?:\w+:)?/', '$0' . $root, $place) ?? '', $operation['places'])] as $place) {
            foreach (PlantedObject::cases() as $object) {
                if (null !== ($gap = $this->gap($operation, $place, $object))) {
                    $gaps[] = $place . ', ' . $object->value . ': ' . $gap;
                }
                $cases += $this->planted ? 1 : 0;
            }
        }
        self::assertGreaterThan(8, $cases);
        self::assertSame([], $gaps, \count($gaps) . ' of ' . $cases . ' cases');
    }

    /** @return iterable<string, array{string}> */
    public static function names(): iterable
    {
        foreach (array_keys(static::operations()) as $name) {
            yield $name => [$name];
        }
    }

    /** The first row that a worker reads after the conversion is the one it reads under the lock for the publication. */
    public function postLoad(): void
    {
        if (!$this->converted instanceof \Closure && ($plant = $this->waited) instanceof \Closure && $this->hasConverted) {
            $this->waited = null;
            $plant();
        }
    }

    /** @return array<string, Operation> */
    abstract protected static function operations(): array;

    /** @param Operation $operation the storage and its rows as they were before the last case */
    protected function reset(array $operation): void
    {
        $fixture = self::fixture();
        self::remove($fixture['base'] . '/outside');
        self::restore($fixture['base'] . '/template-' . (isset($operation['mail']) ? 'mail' : 'media'), $fixture['base'] . '/live');
        mkdir($fixture['base'] . '/outside/folder', 0o750, true);
        file_put_contents($fixture['base'] . '/outside/file', 'canary');
        file_put_contents($fixture['base'] . '/outside/folder/canary', 'canary');
        $registry = self::getContainer()->get(ManagerRegistry::class);

        if (!$this->entities()->isOpen()) {
            $registry->resetManager();
        }
        $this->entities()->clear();

        foreach (['media_asset', 'media_folder', 'mail_intent', 'messenger_messages', 'fixture_load'] as $table) {
            $this->entities()->getConnection()->executeStatement('DELETE FROM ' . $table);
        }
        $this->converted = $this->waited = null;
        $this->row(self::ID);
        $this->row(self::DOCUMENT);

        if (isset($operation['given'])) {
            $operation['given']($this);
        }
        $this->entities()->clear();
        $this->log = [];
        $this->hung = false;
    }

    protected function template(): void
    {
        $fixture = self::fixture();
        $media = $fixture['base'] . '/live/parent/media';
        $mail = $fixture['base'] . '/live/parent/mail';
        $files = new Filesystem();
        $files->mkdir([$media . '/private/tombstones', $media . '/private/work', $media . '/protected', $media . '/contact-attachments', $mail], 0o700);
        $files->copy($fixture['image'], $media . '/private/' . self::ID . '/original.png');
        $files->copy($fixture['image'], $media . '/private/' . self::GONE . '/original.png');
        $files->dumpFile($media . '/private/' . self::DOCUMENT . '/original.pdf', self::PDF);
        $files->dumpFile($media . '/private/tombstones/' . self::GONE . '.json', '{}');
        $files->dumpFile($media . '/contact-attachments/' . self::ATTACHMENT, 'attachment');
        $files->dumpFile($media . '/private/' . self::ID . '/lock', '');

        foreach ([self::ID, self::GONE] as $id) {
            $files->mirror($fixture['base'] . '/converted', $media . '/public/' . $id . '/v2-' . $fixture['hash']);
        }
        new FilesystemMailSnapshotStore($mail, static fn (): bool => true)->stage($this->newIntent(), self::MAIL, self::PREVIEW);

        foreach (['.snapshot.lock', 'deletions.jsonl', 'newsletter-erasures.jsonl', 'account-erasures.jsonl'] as $name) {
            $files->dumpFile($mail . '/' . $name, '');
            $files->chmod($mail . '/' . $name, 0o600);
        }

        foreach ([self::ID, self::DOCUMENT] as $id) {
            $this->row($id);
            $this->records()->write($this->asset($id));
        }
        $this->lock()->lock(MediaWriteLock::WRITE);
        $this->lock()->lock(MediaWriteLock::BACKUP);
        $this->lock()->lock('media-regenerate-' . self::ID);
        self::assertSame([], $this->log);
        // An operation needs one of the two storages; without the other there is less to restore.
        $files->mirror($fixture['base'] . '/live/parent/mail', $fixture['base'] . '/template-mail/parent/mail');
        $files->remove($mail);
        $files->rename($fixture['base'] . '/live', $fixture['base'] . '/template-media');
    }

    protected function row(string $id): void
    {
        $fixture = self::fixture();
        $document = self::DOCUMENT === $id;
        $asset = new MediaAsset($id, $document ? hash('sha256', self::PDF) : $fixture['hash'], $document ? 'document' : 'image');
        $asset->filename = $document ? 'document.pdf' : 'image.png';
        $asset->mime = $document ? 'application/pdf' : 'image/png';
        $asset->originalBytes = $document ? \strlen(self::PDF) : (int) filesize($fixture['image']);
        $asset->uploadedAt = new \DateTimeImmutable('2026-12-24T00:00:00+00:00');

        if (!$document) {
            // Without a description an image is never released (#2598).
            $asset->alt = ['en' => 'A blue bar'];
            [$asset->width, $asset->height] = [500, 20];

            foreach ($fixture['variants'] as $variant) {
                $asset->addVariant($variant['width'], $variant['height'], $variant['bytes'], 'v2');
            }
        }
        $asset->markReady();
        $this->entities()->persist($asset);
        $this->entities()->flush();
    }

    protected function asset(string $id, bool $processing = false): MediaAsset
    {
        if ($processing) {
            $this->entities()->getConnection()->executeStatement("UPDATE media_asset SET status = 'processing', variants = '[]' WHERE id = ?", [$id]);
            $this->entities()->clear();
        }

        return $this->entities()->find(MediaAsset::class, $id) ?? throw new \RuntimeException('The asset is gone.');
    }

    protected function newIntent(): MailIntent
    {
        $at = new \DateTimeImmutable('2026-12-24T00:00:00+00:00');
        $intent = MailIntent::queueWithId(self::INTENT, 'contact-reply', self::NEW, 'visitor', 'visitor@example.test', [], $at, null, null, transportRoute: 'sink');
        self::assertTrue($intent->claim('worker', $at, 60));

        return $intent;
    }

    /** The row says what is on the disk, as after a preparation: a store that reads it must find these bytes. */
    protected function intent(): MailIntent
    {
        $intent = $this->newIntent();
        $sidecar = json_encode(['sha256' => hash('sha256', self::MAIL), 'subject' => 'Subject', 'html' => '<p>Original</p>', 'text' => 'Original', 'headers' => explode("\r\n\r\n", self::MAIL, 2)[0]], \JSON_THROW_ON_ERROR);
        $intent->prepare('2026/12/' . self::INTENT . '.eml', hash('sha256', self::MAIL), hash('sha256', $sidecar), \strlen(self::MAIL), self::INTENT . '@basic.invalid', 'Subject');
        $this->entities()->getConnection()->executeStatement('DELETE FROM mail_intent');
        $this->entities()->clear();
        $this->entities()->persist($intent);
        $this->entities()->flush();

        return $intent;
    }

    protected function entities(): EntityManagerInterface
    {
        return self::getContainer()->get(EntityManagerInterface::class);
    }

    protected function media(string $path = ''): string
    {
        return self::fixture()['base'] . '/live/parent/media' . ('' === $path ? '' : '/' . $path);
    }

    protected function mail(string $path = ''): string
    {
        return self::fixture()['base'] . '/live/parent/mail' . ('' === $path ? '' : '/' . $path);
    }

    protected function lock(): MediaWriteLock
    {
        return new MediaWriteLock($this->media());
    }

    protected function logger(): AbstractLogger
    {
        return new class(function (string $message): void {
            $this->log[] = $message;
        }) extends AbstractLogger {
            public function __construct(private readonly \Closure $note)
            {
            }

            public function log($level, string|\Stringable $message, array $context = []): void
            {
                ($this->note)((string) $message);
            }
        };
    }

    protected function records(): MediaRecords
    {
        return new MediaRecords($this->entities(), $this->media(), $this->logger(), self::getContainer()->get(Clock::class), $this->lock());
    }

    protected function bus(): MessageBusInterface
    {
        $bus = self::createStub(MessageBusInterface::class);
        $bus->method('dispatch')->willReturnCallback(static fn (object $message): Envelope => new Envelope($message));

        return $bus;
    }

    /** The conversion ran once, for the fixture; here its files are copied. */
    protected function converter(): ImageConversion
    {
        $this->hasConverted = false;

        return new readonly class(self::fixture(), function (): void {
            $this->hasConverted = true;

            if (($plant = $this->converted) instanceof \Closure) {
                $this->converted = null;
                $this->hasConverted = false;
                $plant();
            }
        }) implements ImageConversion {
            /** @param array{base: string} $fixture */
            public function __construct(private array $fixture, private \Closure $after)
            {
            }

            public function convert(string $input, string $work): array
            {
                [$width, $height] = GdConversion::dimensions($input);
                $variants = [];

                foreach (GdConversion::widths($width) as $size) {
                    $file = $this->fixture['base'] . '/converted' . (500 === $width ? '' : '-' . $width) . '/' . $size . '.webp';

                    if (!is_file($file)) {
                        new Filesystem()->mkdir(\dirname($file));
                        new GdConversion()->convert($input, \dirname($file));
                    }
                    copy($file, $work . '/' . $size . '.webp');
                    $variants[] = ['width' => $size, 'height' => max(1, (int) round($height * $size / $width)), 'bytes' => (int) filesize($file)];
                }
                ($this->after)();

                return $variants;
            }
        };
    }

    protected function pipeline(?ImageConversion $converter = null): MediaPipeline
    {
        return new MediaPipeline($this->entities(), $this->bus(), $converter ?? $this->converter(), $this->lock(), $this->media(), self::getContainer()->get(SiteBrandReader::class), self::getContainer()->get(Clock::class), $this->records(), self::getContainer()->get(Transaction::class), $this->logger(), 0);
    }

    protected function regenerator(?ImageConversion $converter = null): MediaRegenerator
    {
        return new MediaRegenerator($this->entities(), $this->bus(), $converter ?? $this->converter(), $this->lock(), new VerifiedMediaFiles($this->media()), $this->media(), self::getContainer()->get(Clock::class), 0, $this->records());
    }

    protected function documents(): DocumentImport
    {
        return new DocumentImport($this->entities(), $this->lock(), $this->media(), self::getContainer()->get(SiteBrandReader::class), self::getContainer()->get(Clock::class), $this->records(), $this->logger(), 0);
    }

    protected function admin(): DoctrineMediaAdmin
    {
        return new DoctrineMediaAdmin($this->entities(), $this->lock(), [], $this->media(), $this->logger(), $this->records(), MediaNames::plain());
    }

    protected function inventory(): DoctrineReleaseInventory
    {
        $uses = self::createStub(PublicMediaUses::class);
        $uses->method('revision')->willReturn('1');
        $uses->method('at')->willReturn([['assetId' => self::ID, 'source' => 'test', 'sourceId' => '1', 'sourceVersion' => 1, 'locale' => 'en', 'placement' => 'body', 'bodyDigest' => '', 'publishedAt' => '', 'state' => 'current']]);

        return new DoctrineReleaseInventory($this->entities(), $uses, new VerifiedMediaFiles($this->media()), $this->lock(), self::getContainer()->get(Clock::class), self::getContainer()->get(Transaction::class), $this->media());
    }

    protected function attachments(): LocalContactAttachmentFiles
    {
        return new LocalContactAttachmentFiles($this->media('contact-attachments'), 0);
    }

    protected function mailStore(): LockedMailSnapshotStore
    {
        return new LockedMailSnapshotStore(new FilesystemMailSnapshotStore($this->mail(), static fn (): bool => true), $this->entities()->getConnection(), $this->mail());
    }

    protected function qaVolume(): QaVolumeMedia
    {
        $lock = $this->lock();
        $files = new VerifiedMediaFiles($this->media());
        $pipeline = new MediaPipeline($this->entities(), $this->bus(), $this->converter(), $lock, $this->media(), self::getContainer()->get(SiteBrandReader::class), self::getContainer()->get(Clock::class), $this->records(), self::getContainer()->get(Transaction::class), $this->logger(), 0);
        $regenerator = new MediaRegenerator($this->entities(), $this->bus(), $this->converter(), $lock, $files, $this->media(), self::getContainer()->get(Clock::class), 0);
        $admin = new DoctrineMediaAdmin($this->entities(), $lock, [], $this->media(), $this->logger(), $this->records(), MediaNames::plain());

        return new QaVolumeMedia($this->entities(), self::getContainer()->get(Trees::class), $lock, $pipeline, $regenerator, $admin, $files, $this->media());
    }

    /** The first line a script of backend/bin says; its input ends at once, so that it releases the lock. */
    protected function script(string $name, string ...$arguments): string
    {
        $process = proc_open([\PHP_BINARY, \dirname(__DIR__, 2) . '/bin/' . $name, ...array_values($arguments)], [['pipe', 'r'], ['pipe', 'w'], ['file', '/dev/null', 'w']], $pipes);
        self::assertIsResource($process);
        $read = [$pipes[1]];
        $write = $except = [];

        try {
            if (1 !== stream_select($read, $write, $except, self::PATIENCE - 1)) {
                proc_terminate($process, 9);
                $this->hung = true;
            }
            $line = trim((string) fgets($pipes[1]));
            fwrite($pipes[0], "release\n");
        } finally {
            array_map(fclose(...), $pipes);
            $code = proc_close($process);
        }

        return 0 === $code ? $line : throw new \RuntimeException($name . ' ended with ' . $code);
    }

    /** A set with an archive, or with a picture for the real converter. */
    protected static function set(bool $picture = false): DemoSet
    {
        $class = new \ReflectionClass(DemoSet::class);
        $set = $class->newInstanceWithoutConstructor();
        $class->getConstructor()?->invokeArgs($set, ['example', 'set-example', [], [], [], [], [], ...($picture
            ? ['gallery' => ['picture' => ['file' => self::fixture()['image'], 'folder' => null]]]
            : ['archives' => ['example' => ['files' => ['readme.md' => 'A small archive.'], 'titles' => ['en' => 'Example'], 'fileName' => null]]])]);

        return $set;
    }

    /** @return array{key: string, id: string, data: array<string, mixed>, links: array<string, string>} */
    protected static function qa(): array
    {
        static $row = null;

        return $row ??= new QaVolumePlan(new FixedClock()->now())->inventories()['asset'][0];
    }

    protected static function hash(): string
    {
        return self::fixture()['hash'];
    }

    protected static function next(): string
    {
        return self::fixture()['next'];
    }

    /** @return array{base: string, image: string, replacement: string, hash: string, next: string, variants: list<array{width: int, height: int, bytes: int}>} */
    protected static function fixture(): array
    {
        if (null !== self::$fixture) {
            return self::$fixture;
        }
        $base = realpath(sys_get_temp_dir()) . '/storage-objects-' . bin2hex(random_bytes(4));
        mkdir($base . '/converted', 0o700, true);
        file_put_contents($base . '/upload.pdf', self::PDF);

        foreach (['image' => 0x336699, 'replacement' => 0x996633] as $name => $colour) {
            $image = imagecreatetruecolor(500, 20);
            self::assertNotFalse($image);
            imagefill($image, 0, 0, $colour);
            imagepng($image, $base . '/' . $name . '.png');
        }

        return self::$fixture = [
            'base'        => $base,
            'image'       => $base . '/image.png',
            'replacement' => $base . '/replacement.png',
            'hash'        => (string) hash_file('sha256', $base . '/image.png'),
            'next'        => (string) hash_file('sha256', $base . '/replacement.png'),
            'variants'    => new GdConversion()->convert($base . '/image.png', $base . '/converted'),
        ];
    }

    /** Repairs only what differs: with a new copy for each of the many cases the table would take three times as long. */
    protected static function restore(string $from, string $to): void
    {
        clearstatcache();

        if (is_link($to) || (file_exists($to) && filetype($to) !== filetype($from))) {
            self::remove($to);
        }

        if (is_dir($from)) {
            is_dir($to) ? chmod($to, 0o700) : mkdir($to, 0o700);

            foreach (array_diff((array) scandir($to), (array) scandir($from)) as $name) {
                self::remove($to . '/' . $name);
            }

            foreach (array_diff((array) scandir($from), ['.', '..']) as $name) {
                self::restore($from . '/' . $name, $to . '/' . $name);
            }

            return;
        }

        if (!is_file($to) || 0o100600 !== fileperms($to) || file_get_contents($to) !== file_get_contents($from)) {
            self::remove($to);
            copy($from, $to);
            chmod($to, 0o600);
        }
    }

    protected static function remove(string $path): void
    {
        if (is_link($path) || (file_exists($path) && !is_dir($path))) {
            unlink($path);
        } elseif (is_dir($path)) {
            chmod($path, 0o700);

            foreach (array_diff((array) scandir($path), ['.', '..']) as $name) {
                self::remove($path . '/' . $name);
            }
            rmdir($path);
        }
    }

    /** @param Operation $operation */
    private function gap(array $operation, string $place, PlantedObject $object): ?string
    {
        $this->reset($operation);
        $base = self::fixture()['base'];
        [$moment, $path] = str_contains($place, ':') ? explode(':', $place, 2) : ['', $place];
        $folder = str_ends_with($path, '/');
        $path = $base . '/live/parent' . ('../' === $path ? '' : '/' . rtrim($path, '/'));
        $matches = str_contains(basename($path), 'sf.') ? glob($path . '*.lock') : [];
        $path = \is_array($matches) && isset($matches[0]) ? $matches[0] : $path;
        $outside = [];
        $this->planted = false;
        $plant = function () use ($object, $path, $folder, $base, &$outside): void {
            $this->planted = $object->plant($path, $folder, $base . '/outside');
            $outside = ObjectTree::of($base . '/outside');
        };

        match ($moment) {
            ''                 => $plant(),
            'converted'        => $this->converted = $plant,
            'started', 'ended' => ConverterMoment::prepare($base, $moment, $object, $path, $folder),
            default            => $this->waited = $plant,
        };

        if ('' === $moment && !$this->planted) {
            return null;
        }
        $public = array_keys(ObjectTree::of($base . '/live/parent/media/public', $base . '/live/parent/media/protected'));
        $outcome = null;
        pcntl_alarm(self::PATIENCE);

        try {
            $silent = $operation['run']($this) && [] === $this->log;
        } catch (AssertionFailedError $error) {
            throw $error;
        } catch (\Throwable $error) {
            $silent = '' === $error->getMessage() && !$error instanceof HttpExceptionInterface;
            $outcome = $error;
        } finally {
            pcntl_alarm(0);
        }

        if (\in_array($moment, ['started', 'ended'], true)) {
            [$this->planted, $outside] = ConverterMoment::result($base);
        }

        if (!$this->planted) {
            return null;
        }

        if (PlantedObject::Unreadable === $object && file_exists($path)) {
            chmod($path, $folder ? 0o700 : 0o600);
        }
        $after = ObjectTree::of($base . '/outside');
        $place = \in_array($place, ['../', 'media/', 'mail/'], true) ? $place : (preg_replace('/^((?:\w+:)?)(?:media|mail)\//', '$1', $place) ?? '');
        $quiet = \in_array($object, $operation['quiet'][$place] ?? [], true) || (PlantedObject::Unreadable === $object && \in_array($place, $operation['unread'] ?? [], true));
        $new = array_filter(array_diff(array_keys(ObjectTree::of($base . '/live/parent/media/public', $base . '/live/parent/media/protected')), $public), static fn (string $entry): bool => !str_starts_with($entry . '/', $path . '/'));

        return match (true) {
            $this->hung                        => 'it hangs',
            $outside !== $after                => 'the outside changed: ' . implode(', ', array_keys(array_diff_assoc($outside, $after) + array_diff_assoc($after, $outside))),
            $silent && !$quiet                 => 'no message',
            !$silent && [] !== $new && !$quiet => 'new in public: ' . implode(', ', $new) . ($outcome instanceof \Throwable ? ' (' . $outcome->getMessage() . ')' : ''),
            default                            => null,
        };
    }
}
