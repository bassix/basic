<?php

declare(strict_types=1);

namespace App\Tests\Integration\Media;

use App\Core\Media\Application\MediaWriteLock;
use App\Core\Media\Domain\MediaAsset;
use App\Core\Media\Infrastructure\DoctrineMediaAdmin;
use App\Core\Media\Infrastructure\GdConversion;
use App\Core\Media\Infrastructure\MediaPipeline;
use App\Core\Media\Infrastructure\MediaRecords;
use App\Core\Media\Presentation\Console\StorageCheckCommand;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Transaction;
use App\Core\Site\Application\SiteBrandReader;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\Group;
use Psr\Log\AbstractLogger;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Tester\CommandTester;
use Symfony\Component\Filesystem\Filesystem;
use Symfony\Component\Messenger\MessageBusInterface;
use Symfony\Component\Uid\Uuid;

/**
 * Readable originals, strict records and tombstones (#937). Every test owns its storage directory and never lists the
 * shared `var/media`; the services are built by hand on that directory.
 */
#[Group('critical')]
final class MediaRecordsTest extends KernelTestCase
{
    private string $storage = '';

    /** @var list<array{event: mixed, assetId: mixed}> */
    private array $logged = [];

    protected function setUp(): void
    {
        self::bootKernel();
        self::getContainer()->get(SettingsSeeder::class)->seed();
        $this->storage = self::getContainer()->getParameter('kernel.project_dir') . '/var/records-test-' . bin2hex(random_bytes(8));
        new Filesystem()->mkdir([$this->storage . '/public', $this->storage . '/private']);
    }

    protected function tearDown(): void
    {
        new Filesystem()->remove($this->storage);
        parent::tearDown();
    }

    public function testAnUploadStoresAReadableOriginalWithAStrictRecordAndNoReleaseGrant(): void
    {
        $id = $this->import();
        $directory = $this->storage . '/private/' . $id;
        $names = scandir($directory);
        self::assertSame(['.', '..', 'original.png', 'record.json'], $names);
        self::assertSame(0600, fileperms($directory . '/record.json') & 0777);
        $record = json_decode((string) file_get_contents($directory . '/record.json'), true, flags: JSON_THROW_ON_ERROR);
        self::assertIsArray($record);
        self::assertSame(['schema', 'id', 'kind', 'hash', 'mime', 'originalBytes', 'original', 'filename', 'folderId', 'key', 'title', 'alt', 'caption', 'uploadedAt', 'trashed', 'publicName'], array_keys($record));
        self::assertSame([3, $id, 'image', 'image/png', 'original.png'], [$record['schema'], $record['id'], $record['kind'], $record['mime'], $record['original']]);
        self::assertFalse($record['trashed']);
        self::assertNull($record['publicName'], 'An upload has no public name; a release gives the one it carries.');
        self::assertSame(hash_file('sha256', $directory . '/original.png'), $record['hash']);
        self::assertTrue(MediaRecords::valid($directory . '/record.json', $id));
        self::assertSame([], $this->records()->check(false), 'a fresh upload is consistent');
    }

    public function testRepairRestoresTheModuleFromTheDatabase(): void
    {
        $id = $this->import('project_gallery');
        $path = $this->storage . '/private/' . $id . '/record.json';
        $original = file_get_contents($path);
        self::assertIsString($original);
        $record = json_decode($original, true, flags: JSON_THROW_ON_ERROR);
        self::assertSame([4, 'project_gallery'], [$record['schema'], $record['origin']]);
        self::assertTrue(MediaRecords::valid($path, $id));
        $record['origin'] = '../other';
        file_put_contents($path, json_encode($record, JSON_THROW_ON_ERROR));
        self::assertFalse(MediaRecords::valid($path, $id));
        $this->entities()->clear();
        self::assertSame([['code' => 'record_invalid', 'id' => $id, 'repaired' => true]], $this->records()->check(true));
        self::assertSame($original, file_get_contents($path));
        self::assertSame([], $this->records()->check(false));
    }

    public function testAMetadataChangeRewritesTheRecordAndAFailedRecordWriteIsLoggedNotFatal(): void
    {
        $id = $this->import();
        $record = $this->storage . '/private/' . $id . '/record.json';
        $admin = $this->admin();
        $admin->change($id, ['version' => 1, 'title' => (object) ['en' => 'Harbour'], 'key' => 'harbour']);
        $stored = json_decode((string) file_get_contents($record), true, flags: JSON_THROW_ON_ERROR);
        self::assertSame(['en' => 'Harbour'], $stored['title']);
        self::assertSame('harbour', $stored['key']);
        // A symlink in place of the record makes the write fail after the commit: the change stays, the event is logged.
        unlink($record);
        symlink($this->storage . '/elsewhere.json', $record);
        $item = $admin->change($id, ['version' => 2, 'alt' => (object) ['en' => 'Boats']]);
        self::assertSame(['en' => 'Boats'], $item['alt'] ?? null);
        self::assertSame([['event' => 'media_record_failed', 'assetId' => $id]], $this->logged);
        self::assertFileDoesNotExist($this->storage . '/elsewhere.json');
        $findings = $this->records()->check(true);
        self::assertSame([['code' => 'record_invalid', 'id' => $id, 'repaired' => true]], $findings);
        self::assertSame(['en' => 'Boats'], json_decode((string) file_get_contents($record), true, flags: JSON_THROW_ON_ERROR)['alt']);
        self::assertSame([], $this->records()->check(false));
    }

    public function testThePublicNameIsRecordedAfterTheCommitAndOnlyAWellFormedNameIsTrusted(): void
    {
        $id = $this->import();
        $path = $this->storage . '/private/' . $id . '/record.json';
        $name = static fn (): mixed => json_decode((string) file_get_contents($path), true, flags: JSON_THROW_ON_ERROR)['publicName'];
        $this->admin()->change($id, ['version' => 1, 'publicName' => 'harbour-view']);
        self::assertSame('harbour-view', $name());
        self::assertTrue(MediaRecords::valid($path, $id));
        // A release names the medium inside a transaction that its caller commits: the record waits for the outermost write.
        $lock = new MediaWriteLock($this->storage);
        $records = $this->records();
        $asset = $this->entities()->find(MediaAsset::class, $id);
        self::assertInstanceOf(MediaAsset::class, $asset);
        $lock->run(function () use ($lock, $records, $asset, $name): void {
            $lock->run(function () use ($lock, $records, $asset): void {
                $asset->name('quay');
                $this->entities()->flush();
                $records->after($lock, $asset->id);
            });
            self::assertSame('harbour-view', $name(), 'An inner write is not the commit.');
        });
        self::assertSame('quay', $name());

        try {
            $lock->run(function () use ($lock, $records, $asset): never {
                $asset->name('rolled-back');
                $records->after($lock, $asset->id);

                throw new \RuntimeException('The publication failed.');
            });
        } catch (\RuntimeException) {
        }
        self::assertSame('quay', $name(), 'A write that throws leaves the record alone.');
        $lock->run(static function (): void {
        });
        self::assertSame('quay', $name(), 'A dropped task does not run with a later write.');
        $this->entities()->clear();
        self::assertSame([], $this->records()->check(false));
        // Outside a write the record follows at once, and a missing row is passed over.
        $asset = $this->entities()->find(MediaAsset::class, $id);
        self::assertInstanceOf(MediaAsset::class, $asset);
        $asset->name('pier');
        $this->entities()->flush();
        $records->after($lock, Uuid::v7()->toRfc4122(), $asset->id);
        self::assertSame('pier', $name());
        self::assertSame([], $this->logged);

        foreach (['Pier', 'a--b', '../pier', '', 7, ['pier'], str_repeat('a', 81)] as $invalid) {
            $record = json_decode((string) file_get_contents($path), true, flags: JSON_THROW_ON_ERROR);
            $record['publicName'] = $invalid;
            file_put_contents($path, json_encode($record, JSON_THROW_ON_ERROR));
            self::assertFalse(MediaRecords::valid($path, $id), json_encode($invalid, JSON_THROW_ON_ERROR));
        }
        self::assertSame([['code' => 'record_invalid', 'id' => $id, 'repaired' => true]], $this->records()->check(true));
        self::assertSame('pier', $name());
    }

    public function testLegacyRecordsUpgradeAndTrashedRecordsRetainFilesWithoutAReleaseGrant(): void
    {
        $id = $this->import();
        $directory = $this->storage . '/private/' . $id;
        $path = $directory . '/record.json';
        $legacy = json_decode((string) file_get_contents($path), true, flags: JSON_THROW_ON_ERROR);
        unset($legacy['trashed'], $legacy['publicName']);
        $legacy['schema'] = 1;
        file_put_contents($path, json_encode($legacy, JSON_THROW_ON_ERROR));
        self::assertTrue(MediaRecords::valid($path, $id), 'Schema 1 remains readable and means active.');
        self::assertSame([['code' => 'record_stale', 'id' => $id, 'repaired' => true]], $this->records()->check(true));
        self::assertFalse(json_decode((string) file_get_contents($path), true, flags: JSON_THROW_ON_ERROR)['trashed']);
        // Schema 2 is what every installation has before #2596: readable, reported as stale, rewritten by the repair.
        $second = json_decode((string) file_get_contents($path), true, flags: JSON_THROW_ON_ERROR);
        unset($second['publicName']);
        $second['schema'] = 2;
        file_put_contents($path, json_encode($second, JSON_THROW_ON_ERROR));
        self::assertTrue(MediaRecords::valid($path, $id));
        self::assertSame([['code' => 'record_stale', 'id' => $id, 'repaired' => false]], $this->records()->check(false));
        self::assertSame([['code' => 'record_stale', 'id' => $id, 'repaired' => true]], $this->records()->check(true));
        $third = json_decode((string) file_get_contents($path), true, flags: JSON_THROW_ON_ERROR);
        self::assertSame([3, null], [$third['schema'], $third['publicName']]);
        self::assertSame([], $this->records()->check(false));
        $asset = $this->entities()->find(MediaAsset::class, $id);
        self::assertInstanceOf(MediaAsset::class, $asset);
        $asset->trash(['kind' => 'trash']);
        $this->entities()->flush();
        $this->records()->write($asset);
        $stored = json_decode((string) file_get_contents($path), true, flags: JSON_THROW_ON_ERROR);
        self::assertTrue($stored['trashed']);
        self::assertArrayNotHasKey('releasedProfile', $stored);
        self::assertArrayNotHasKey('releasedVariants', $stored);
        self::assertArrayNotHasKey('releaseEvidence', $stored);
        self::assertTrue(MediaRecords::valid($path, $id));
        new Filesystem()->mkdir($this->storage . '/public/' . $id);
        file_put_contents($this->storage . '/public/' . $id . '/retained.webp', 'canary-rendition');
        self::assertSame([], $this->records()->check(true, true));
        self::assertFileExists($directory . '/original.png');
        self::assertSame('canary-rendition', file_get_contents($this->storage . '/public/' . $id . '/retained.webp'));
        self::assertFileDoesNotExist($this->storage . '/private/tombstones/' . $id . '.json');
        $asset = $this->entities()->find(MediaAsset::class, $id);
        self::assertInstanceOf(MediaAsset::class, $asset);
        self::assertTrue($asset->trashed, 'The lifecycle flag survives ORM hydration.');
        $asset->restore();
        $this->entities()->flush();
        $this->records()->write($asset);
        self::assertFalse(json_decode((string) file_get_contents($path), true, flags: JSON_THROW_ON_ERROR)['trashed']);
        self::assertNull($asset->releasedProfile);
        self::assertSame([], $this->records()->check(true));
        self::assertFileExists($directory . '/original.png');
        self::assertFileDoesNotExist($this->storage . '/private/tombstones/' . $id . '.json');
    }

    public function testADeleteWhoseCleanupFailsIsFinishedByTheRepairAndTheSecondRunIsClean(): void
    {
        $id = $this->import();
        $this->import(); // another live asset: the table is not empty
        $directory = $this->storage . '/private/' . $id;
        $failing = new class() extends Filesystem {
            /** @param string|iterable<mixed> $files */
            public function remove(string|iterable $files): void
            {
                throw new \RuntimeException('Private exception canary');
            }
        };
        $this->admin()->change($id, null, 1, action: 'trash');
        self::assertNull($this->admin($failing)->change($id, null, 2));
        self::assertSame(0, $this->entities()->getRepository(MediaAsset::class)->count(['id' => $id]));
        self::assertFileExists($this->storage . '/private/tombstones/' . $id . '.json');
        self::assertFileExists($directory . '/original.png', 'the files are still there after the failed cleanup');
        self::assertSame([['event' => 'media_cleanup_failed', 'assetId' => $id]], $this->logged);
        self::assertSame([['code' => 'erasure_pending', 'id' => $id, 'repaired' => false]], $this->records()->check(false));
        self::assertDirectoryExists($directory, 'a report without --repair removes nothing');
        self::assertSame([['code' => 'erasure_pending', 'id' => $id, 'repaired' => true]], $this->records()->check(true));
        self::assertDirectoryDoesNotExist($directory);
        self::assertFileExists($this->storage . '/private/tombstones/' . $id . '.json', 'the tombstone stays as the proof of the erasure');
        self::assertSame([], $this->records()->check(true));
    }

    public function testTheCheckNamesWhatWouldStopABackup(): void
    {
        $id = $this->import();
        symlink('/etc', $this->storage . '/public/' . "a\nb");
        posix_mkfifo($this->storage . '/private/' . $id . '/pipe', 0600);
        symlink('/etc', $this->storage . '/private/work/link');
        $command = new CommandTester(new StorageCheckCommand($this->records(), new MediaWriteLock($this->storage), 'test'));
        self::assertSame(Command::FAILURE, $command->execute(['--repair' => true]));
        self::assertStringContainsString('foreign_entry private/' . $id . '/pipe', $command->getDisplay());
        self::assertStringContainsString('foreign_entry public/a?b', $command->getDisplay());
        self::assertStringNotContainsString('work/link', $command->getDisplay());
        self::assertTrue(is_link($this->storage . '/public/' . "a\nb"), 'The check removes nothing of it.');
    }

    public function testWithoutADurableTombstoneTheRowIsNotDeleted(): void
    {
        $id = $this->import();
        $this->admin()->change($id, null, 1, action: 'trash');
        // A file in the place of the tombstone directory: the intent cannot be written, so nothing is deleted.
        file_put_contents($this->storage . '/private/tombstones', 'blocked');

        try {
            $this->admin()->change($id, null, 2);
            self::fail('The delete must fail closed.');
        } catch (Rejected) {
        }
        $this->entities()->clear();
        self::assertSame(1, $this->entities()->getRepository(MediaAsset::class)->count(['id' => $id]));
        self::assertFileExists($this->storage . '/private/' . $id . '/original.png');
    }

    public function testAnAbandonedDeleteCannotEraseALiveAssetAgainstAnEmptyDatabase(): void
    {
        $id = $this->import();
        $directory = $this->storage . '/private/' . $id;
        // Killed between tombstone and commit, then the database is lost: tombstone, files, no row, no other asset.
        $this->records()->tombstone($id);
        $this->entities()->getConnection()->executeStatement('DELETE FROM media_asset');
        $command = new CommandTester(new StorageCheckCommand($this->records(), new MediaWriteLock($this->storage), 'prod'));
        self::assertSame(Command::FAILURE, $command->execute(['--repair' => true, '--force' => true]));
        self::assertStringContainsString('erasure_refused ' . $id, $command->getDisplay());
        self::assertFileExists($directory . '/original.png');
        self::assertFileExists($directory . '/record.json');
    }

    public function testATombstoneNeverOutweighsALiveRow(): void
    {
        $id = $this->import();
        $this->records()->tombstone($id);
        self::assertSame([['code' => 'tombstone_live', 'id' => $id, 'repaired' => true]], $this->records()->check(true));
        self::assertFileDoesNotExist($this->storage . '/private/tombstones/' . $id . '.json');
        self::assertFileExists($this->storage . '/private/' . $id . '/original.png');
        self::assertSame([], $this->records()->check(false));
    }

    public function testAnEmptyOrWrongDatabaseNeverCostsFiles(): void
    {
        $orphan = Uuid::v7()->toRfc4122();
        new Filesystem()->mkdir([$this->storage . '/private/' . $orphan, $this->storage . '/public/' . $orphan]);
        file_put_contents($this->storage . '/private/' . $orphan . '/original.png', 'kept');
        file_put_contents($this->storage . '/private/' . $orphan . '/record.json', '{}');
        file_put_contents($this->storage . '/public/' . $orphan . '/w8.webp', 'kept');
        $findings = $this->records()->check(true, true);
        self::assertSame([['code' => 'orphan', 'id' => $orphan, 'repaired' => false]], $findings);
        self::assertSame('kept', file_get_contents($this->storage . '/private/' . $orphan . '/original.png'));
        self::assertSame('kept', file_get_contents($this->storage . '/public/' . $orphan . '/w8.webp'));
    }

    public function testASymlinkedOrMalformedRecordIsNeverTrusted(): void
    {
        $id = Uuid::v7()->toRfc4122();
        $directory = $this->storage . '/private/' . $id;
        new Filesystem()->mkdir($directory);
        $record = $directory . '/record.json';
        $good = array_fill_keys(['schema', 'id', 'kind', 'hash', 'mime', 'originalBytes', 'original', 'filename', 'folderId', 'key', 'title', 'alt', 'caption', 'uploadedAt'], null);
        $good = array_replace($good, ['schema' => 1, 'id' => $id, 'original' => 'original.jpg']);
        file_put_contents($record, json_encode($good));
        self::assertTrue(MediaRecords::valid($record, $id));
        self::assertFalse(MediaRecords::valid($record, Uuid::v7()->toRfc4122()), 'another ID');
        file_put_contents($record, json_encode([...$good, 'schema' => 3]));
        self::assertFalse(MediaRecords::valid($record, $id), 'unknown schema');
        file_put_contents($record, json_encode([...$good, 'schema' => 2, 'trashed' => true]));
        self::assertTrue(MediaRecords::valid($record, $id), 'a schema 2 record retains trash state');
        file_put_contents($record, json_encode([...$good, 'schema' => 2, 'trashed' => 1]));
        self::assertFalse(MediaRecords::valid($record, $id), 'trash state must be a boolean');
        file_put_contents($record, json_encode([...$good, 'schema' => 2]));
        self::assertFalse(MediaRecords::valid($record, $id), 'schema 2 requires trash state');
        file_put_contents($record, json_encode([...$good, 'trashed' => true]));
        self::assertFalse(MediaRecords::valid($record, $id), 'schema 1 cannot carry a schema 2 field');
        file_put_contents($record, json_encode([...$good, 'original' => '../../etc/passwd']));
        self::assertFalse(MediaRecords::valid($record, $id), 'a path is not an original');
        file_put_contents($record, json_encode([...$good, 'releasedProfile' => 'v2-x']));
        self::assertFalse(MediaRecords::valid($record, $id), 'a release grant is not part of schema 1');
        file_put_contents($record, 'not json');
        self::assertFalse(MediaRecords::valid($record, $id));
        file_put_contents($record, str_repeat(' ', 300000));
        self::assertFalse(MediaRecords::valid($record, $id), 'oversized');
        unlink($record);
        file_put_contents($this->storage . '/target.json', json_encode($good));
        symlink($this->storage . '/target.json', $record);
        self::assertFalse(MediaRecords::valid($record, $id), 'symlink');
    }

    public function testALegacyOriginalStaysReadableAndTheRepairRenamesIt(): void
    {
        $id = $this->import();
        $directory = $this->storage . '/private/' . $id;
        rename($directory . '/original.png', $directory . '/original');
        unlink($directory . '/record.json');
        self::assertSame($directory . '/original', \App\Core\Media\Infrastructure\OriginalFile::path($this->storage, $id));
        self::assertEqualsCanonicalizing(['original_legacy', 'record_missing'], array_column($this->records()->check(false), 'code'));
        $this->records()->check(true);
        self::assertFileExists($directory . '/original.png');
        self::assertFileDoesNotExist($directory . '/original');
        self::assertSame([], $this->records()->check(false));
    }

    public function testTheRepairNeedsForceInProdAndOtherwiseExitsNonZeroWhileAnythingIsOpen(): void
    {
        $prod = new CommandTester(new StorageCheckCommand($this->records(), new MediaWriteLock($this->storage), 'prod'));
        self::assertSame(Command::INVALID, $prod->execute(['--repair' => true]));
        $id = $this->import();
        unlink($this->storage . '/private/' . $id . '/record.json');
        $dev = new CommandTester(new StorageCheckCommand($this->records(), new MediaWriteLock($this->storage), 'dev'));
        self::assertSame(Command::FAILURE, $dev->execute([]));
        self::assertStringContainsString('record_missing ' . $id, $dev->getDisplay());
        self::assertStringNotContainsString($this->storage, $dev->getDisplay());
        self::assertSame(Command::SUCCESS, $dev->execute(['--repair' => true]));
        self::assertSame(Command::SUCCESS, new CommandTester(new StorageCheckCommand($this->records(), new MediaWriteLock($this->storage), 'prod'))->execute(['--force' => true]));
    }

    /** @param array<string, mixed> $context */
    public function record(array $context): void
    {
        $this->logged[] = ['event' => $context['event'] ?? null, 'assetId' => $context['assetId'] ?? null];
    }

    private function logger(): AbstractLogger
    {
        $test = $this;

        return new class($test) extends AbstractLogger {
            public function __construct(private readonly MediaRecordsTest $test)
            {
            }

            public function log($level, string|\Stringable $message, array $context = []): void
            {
                $this->test->record($context);
            }
        };
    }

    private function records(): MediaRecords
    {
        return new MediaRecords($this->entities(), $this->storage, $this->logger(), self::getContainer()->get(Clock::class), new MediaWriteLock($this->storage));
    }

    private function admin(?Filesystem $files = null): DoctrineMediaAdmin
    {
        return new DoctrineMediaAdmin($this->entities(), new MediaWriteLock($this->storage), [], $this->storage, $this->logger(), $this->records(), \App\Tests\Support\MediaNames::plain(), $files ?? new Filesystem());
    }

    private function import(?string $origin = null): string
    {
        $bus = self::getContainer()->get('media.bus');
        self::assertInstanceOf(MessageBusInterface::class, $bus);
        $pipeline = new MediaPipeline($this->entities(), $bus, new GdConversion(), new MediaWriteLock($this->storage), $this->storage, self::getContainer()->get(SiteBrandReader::class), self::getContainer()->get(Clock::class), $this->records(), self::getContainer()->get(Transaction::class), new \Psr\Log\NullLogger());

        return $pipeline->import(dirname(__DIR__, 2) . '/Fixtures/media/polyglot.png', 'png', 'Harbour.png', origin: $origin);
    }

    private function entities(): EntityManagerInterface
    {
        return self::getContainer()->get(EntityManagerInterface::class);
    }
}
