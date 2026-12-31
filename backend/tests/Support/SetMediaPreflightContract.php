<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Core\Fixtures\DemoMediaPreflight;
use App\Core\Media\Application\DiskReserveReached;
use App\Core\Media\Application\ImageLimits;
use App\Core\Media\Domain\MediaAsset;
use App\Core\Media\Infrastructure\FolderLookup;
use App\Core\Media\Infrastructure\GdConversion;
use App\Core\Newsletter\Domain\Subscriber;
use App\Core\Site\Infrastructure\Persistence\NavigationSeeder;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\Filesystem\Filesystem;
use Symfony\Component\Uid\Uuid;

/** Both writers must preserve all database rows and media bytes when media validation fails. */
trait SetMediaPreflightContract
{
    public function testMissingMediaDirectoryUsesExistingAncestorWithoutCreatingStorage(): void
    {
        $this->gallery();
        $storage = $this->directory . '/not-created/var/media';
        $this->usePreflightStorage($storage);
        self::assertSame('loaded', $this->load(false));
        self::assertDirectoryDoesNotExist($this->directory . '/not-created');
    }

    public function testUnmeasurableMediaStorageNamesThePathAndRefusesBeforeAnyWrite(): void
    {
        $this->gallery();
        $storage = $this->directory . '/unmeasurable-media';
        symlink($this->directory . '/missing-target', $storage);
        $this->usePreflightStorage($storage);
        $this->assertUnchangedRefusal('Cannot measure free disk space for media storage "' . $storage . '"');
    }

    public function testStorageReserveRefusesImageAndArchiveBeforeAnyWrite(): void
    {
        $this->gallery();
        $container = self::getContainer();
        $container->get(NavigationSeeder::class)->seed();
        $storage = WorkerStorage::media();
        $sentinel = $storage . '/private/reserve-canary-' . bin2hex(random_bytes(6));
        $files = new Filesystem();
        $files->dumpFile($sentinel, 'Existing media must survive a storage refusal.');

        try {
            $container->set(DemoMediaPreflight::class, new DemoMediaPreflight(
                new GdConversion(),
                $this->directory,
                $container->get(EntityManagerInterface::class),
                $container->get(FolderLookup::class),
                $storage,
                PHP_INT_MAX - ImageLimits::BYTES * 8,
            ));
            $this->assertStorageRefusal();
            $path = $this->directory . '/mini/set.json';
            $data = json_decode((string) file_get_contents($path), true, 32, \JSON_THROW_ON_ERROR);
            unset($data['gallery']);
            $data['archives'] = [[
                'id'     => 'example',
                'titles' => array_fill_keys(['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'], 'Example'),
            ]];
            $files->mkdir($this->directory . '/mini/examples/example');
            $files->dumpFile($this->directory . '/mini/examples/example/readme.md', 'Small valid archive.');
            file_put_contents($path, json_encode($data, \JSON_THROW_ON_ERROR));
            $this->assertStorageRefusal();
        } finally {
            $files->remove($sentinel);
        }
    }

    public function testForeignMediaKeyRefusesBeforeNavigationSeeding(): void
    {
        $this->gallery();
        $entities = self::getContainer()->get(EntityManagerInterface::class);
        $asset = new MediaAsset(Uuid::v7()->toRfc4122(), hash('sha256', 'foreign bytes'));
        $asset->key = 'demo-mini-picture';
        $entities->persist($asset);
        $entities->flush();
        $this->assertUnchangedRefusal('does not belong to this set');
    }

    public function testActivityNaturalKeyConflictRefusesBeforeAnyWrite(): void
    {
        $this->gallery();
        $entities = self::getContainer()->get(EntityManagerInterface::class);
        $entities->persist(new Subscriber(Uuid::v7()->toRfc4122(), 'foreign@example.invalid', 'en', 'test', new \DateTimeImmutable('@0')));
        $entities->flush();
        file_put_contents($this->directory . '/mini/activity.json', json_encode(['subscribers' => [[
            'id' => 'reader', 'email' => 'foreign@example.invalid', 'locale' => 'en', 'status' => 'confirmed', 'lists' => [],
        ]]], \JSON_THROW_ON_ERROR));
        $this->assertUnchangedRefusal('Set activity has a conflicting email');
        file_put_contents($this->directory . '/mini/activity.json', json_encode(['lists' => [[
            'id' => str_repeat('l', 40), 'names' => ['en' => 'Long key'], 'public' => false,
        ]]], \JSON_THROW_ON_ERROR));
        $this->assertUnchangedRefusal('activity list key exceeds its limit');
    }

    public function testNormalizedSharedFoldersConvergeOnRepeatedLoads(): void
    {
        $this->gallery(true);
        $path = $this->directory . '/mini/set.json';
        $data = json_decode((string) file_get_contents($path), true, 32, \JSON_THROW_ON_ERROR);
        $data['gallery'][0]['folder'] = ' Shared /Images';
        $data['gallery'][1]['folder'] = 'Shared/Images';
        file_put_contents($path, json_encode($data, \JSON_THROW_ON_ERROR));
        self::assertSame('loaded', $this->load(false));
        $folder = $this->image()->folder?->id;
        self::assertNotNull($folder);
        $entities = self::getContainer()->get(EntityManagerInterface::class);
        self::assertSame(2, $entities->getRepository(\App\Core\Media\Domain\MediaFolder::class)->count([]));
        self::assertSame('replaced', $this->load(true));
        self::assertSame($folder, $this->image()->folder?->id);
        self::assertSame(2, $entities->getRepository(\App\Core\Media\Domain\MediaFolder::class)->count([]));
    }

    public function testForeseeableWriteValidationRefusesBeforeAnyWrite(): void
    {
        $this->gallery();
        self::assertSame('loaded', $this->load(false));

        foreach (['folder', 'imageAlt', 'tree target', 'media key'] as $invalid) {
            $this->gallery(true);
            $path = $this->directory . '/mini/set.json';
            $data = json_decode((string) file_get_contents($path), true, 32, \JSON_THROW_ON_ERROR);

            if ('folder' === $invalid) {
                $data['gallery'][0]['folder'] = ' ';
            } elseif ('tree target' === $invalid) {
                $data['header'][0]['content'] = 'missing';
            } elseif ('media key' === $invalid) {
                $data['gallery'][0]['id'] = str_repeat('p', 100);
                copy($this->directory . '/mini/media/picture.jpg', $this->directory . '/mini/media/' . $data['gallery'][0]['id'] . '.jpg');
            } else {
                $text = $this->directory . '/mini/content/about.en.md';
                file_put_contents($text, str_replace('"imageAlt":""', '"imageAlt":"' . str_repeat('a', 501) . '"', (string) file_get_contents($text)));
                $data['contents'][0]['image'] = 'picture';
            }
            file_put_contents($path, json_encode($data, \JSON_THROW_ON_ERROR));
            $this->assertUnchangedRefusal('nothing was changed');
        }
    }

    public function testTrashedSetMediaRefusesBeforeAnyWrite(): void
    {
        $this->gallery();
        self::assertSame('loaded', $this->load(false));
        $entities = self::getContainer()->get(EntityManagerInterface::class);
        $entities->getConnection()->update(
            'media_asset',
            ['trashed' => true],
            ['id' => $this->image()->id],
            ['trashed' => \Doctrine\DBAL\Types\Types::BOOLEAN],
        );
        $entities->clear();
        $this->gallery(true);
        $this->assertUnchangedRefusal('is trashed');
    }

    public function testCorruptGalleryRefusesWithoutChangingContentOperatorOrMedia(): void
    {
        $this->gallery();
        self::assertSame('loaded', $this->load(false));
        $rows = $this->databaseRows();
        $files = $this->mediaFiles();
        $this->gallery(true);
        $source = (string) file_get_contents($this->directory . '/mini/media/added.jpg');
        $scan = strpos($source, "\xff\xda");
        self::assertNotFalse($scan);
        $corrupt = $this->directory . '/mini/media/added.jpg';
        file_put_contents($corrupt, substr($source, 0, $scan));
        self::assertNotEmpty(GdConversion::check($corrupt, 'jpg'), 'The header passes the importer type and size checks.');
        self::assertIsString(hash_file('sha256', $corrupt), 'The former filename/hash preflight accepts this file.');

        try {
            $this->load(true);
            self::fail('A JPEG with an undecodable body must refuse the set.');
        } catch (\RuntimeException $error) {
            self::assertStringContainsString('Set media added is invalid', $error->getMessage());
        }
        self::assertSame($rows, $this->databaseRows());
        self::assertSame($files, $this->mediaFiles());
        self::assertSame([], $this->notices());
    }

    private function usePreflightStorage(string $storage): void
    {
        $container = self::getContainer();
        $container->set(DemoMediaPreflight::class, new DemoMediaPreflight(
            new GdConversion(),
            $this->directory,
            $container->get(EntityManagerInterface::class),
            $container->get(FolderLookup::class),
            $storage,
        ));
    }

    private function assertUnchangedRefusal(string $reason): void
    {
        $rows = $this->databaseRows();
        $files = $this->mediaFiles();

        try {
            $this->load(true);
            self::fail('A foreseeable failure must refuse before any write.');
        } catch (\RuntimeException $error) {
            self::assertStringContainsString($reason, $error->getMessage());
        }
        self::assertSame($rows, $this->databaseRows());
        self::assertSame($files, $this->mediaFiles());
        self::assertSame([], $this->notices());
    }

    private function assertStorageRefusal(): void
    {
        $rows = $this->databaseRows();
        $files = $this->mediaFiles();

        try {
            $this->load(true);
            self::fail('Insufficient storage reserve must refuse before any write.');
        } catch (\RuntimeException $error) {
            $cause = $error;

            while (($previous = $cause->getPrevious()) instanceof \Throwable) {
                $cause = $previous;
            }
            self::assertInstanceOf(DiskReserveReached::class, $cause);
            self::assertStringContainsString('nothing was changed', $error->getMessage());
        }
        self::assertSame($rows, $this->databaseRows());
        self::assertSame($files, $this->mediaFiles());
        self::assertSame([], $this->notices());
    }

    private function gallery(bool $replace = false): void
    {
        new Filesystem()->mkdir($this->directory . '/mini/media');
        $this->manifest([...SetOperatorFixture::record(), 'legalName' => $replace ? 'Replacement Company' : 'Original Company']);
        $path = $this->directory . '/mini/set.json';
        $data = json_decode((string) file_get_contents($path), true, 32, \JSON_THROW_ON_ERROR);
        $data['gallery'] = [['id' => 'picture']];

        if ($replace) {
            $data['gallery'][] = ['id' => 'added', 'folder' => 'New folder'];
            file_put_contents(
                $this->directory . '/mini/content/about.en.md',
                "---\n{\"title\":\"Changed\",\"slug\":\"changed\",\"excerpt\":\"\",\"imageAlt\":\"\"}\n---\nReplacement body.\n",
            );
        }

        foreach (array_column($data['gallery'], 'id') as $id) {
            copy(__DIR__ . '/../../../fixtures/demo/web-agency/media/start.jpg', $this->directory . '/mini/media/' . $id . '.jpg');
        }
        file_put_contents(
            $this->directory . '/mini/media/picture.jpg.json',
            $replace ? '{"metadata":{}}' : '{"metadata":{"caption":{"en":"Original caption"}}}',
        );
        file_put_contents($path, json_encode($data, \JSON_THROW_ON_ERROR));
    }

    /** @return array<string, string|int> Relative paths, content hashes and permissions, including empty directories. */
    private function mediaFiles(): array
    {
        $root = WorkerStorage::media();
        $result = [];
        $iterator = new \RecursiveIteratorIterator(
            new \RecursiveDirectoryIterator($root, \FilesystemIterator::SKIP_DOTS),
            \RecursiveIteratorIterator::SELF_FIRST,
        );

        foreach ($iterator as $entry) {
            $path = substr($entry->getPathname(), strlen($root));
            $result[$path] = $entry->isDir() ? 'directory' : (string) hash_file('sha256', $entry->getPathname());
            $result[$path . ':mode'] = $entry->getPerms() & 0777;
        }
        ksort($result);

        return $result;
    }
}
