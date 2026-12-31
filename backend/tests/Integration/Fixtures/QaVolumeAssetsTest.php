<?php

declare(strict_types=1);

namespace App\Tests\Integration\Fixtures;

use App\Core\Blog\Application\BlogRepository;
use App\Core\Blog\Application\LanguageStateStore;
use App\Core\Blog\Domain\BlogContent;
use App\Core\Blog\Domain\LanguageStatus;
use App\Core\Blog\Domain\Post;
use App\Core\Fixtures\QaVolumeMail;
use App\Core\Fixtures\QaVolumeMedia;
use App\Core\Fixtures\QaVolumePages;
use App\Core\Fixtures\QaVolumePlan;
use App\Core\Fixtures\QaVolumeProgress;
use App\Core\Fixtures\QaVolumeReadProgress;
use App\Core\Mail\Application\MailSourceVersionConflict;
use App\Core\Mail\Application\ResendMail;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Media\Application\MediaAdmin;
use App\Core\Media\Application\MediaWriteLock;
use App\Core\Media\Domain\MediaAsset;
use App\Core\Media\Domain\MediaFolder;
use App\Core\Media\Infrastructure\DoctrineMediaAdmin;
use App\Core\Media\Infrastructure\GdConversion;
use App\Core\Media\Infrastructure\MediaPipeline;
use App\Core\Media\Infrastructure\MediaRegenerator;
use App\Core\Media\Infrastructure\OriginalFile;
use App\Core\Media\Infrastructure\VerifiedMediaFiles;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Transaction;
use App\Core\Shared\Application\Trees;
use App\Core\Shared\Domain\FixtureLoad;
use App\Core\Site\Application\NavigationRoots;
use App\Core\Site\Application\NavigationStore;
use App\Core\Site\Application\PageContent;
use App\Core\Site\Application\PageContentLifecycle;
use App\Core\Site\Application\PageRoutes;
use App\Core\Site\Application\PageStore;
use App\Core\Site\Application\SiteBrandReader;
use App\Core\Site\Domain\ManagedPage;
use App\Core\Site\Domain\NavigationEntry;
use App\Core\Site\Infrastructure\Persistence\NavigationSeeder;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\FixedClock;
use App\Tests\Support\QaVolumeSession;
use App\Tests\Support\StorageRecords;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\Persistence\ManagerRegistry;
use PHPUnit\Framework\Attributes\DataProvider;
use Psr\Log\NullLogger;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Filesystem\Filesystem;
use Symfony\Component\Messenger\MessageBusInterface;

final class QaVolumeAssetsTest extends KernelTestCase
{
    private string $storage = '';
    private ?QaVolumePlan $plan = null;

    /** @var array<string, int> */
    private array $before = [];

    protected function setUp(): void
    {
        self::bootKernel();
        self::getContainer()->get(SettingsSeeder::class)->seed();
        self::getContainer()->get(NavigationSeeder::class)->seed();
        $this->plan = new QaVolumePlan(new FixedClock()->now());
        $this->storage = \dirname(__DIR__, 3) . '/var/qa-assets-' . bin2hex(random_bytes(8));
        new Filesystem()->mkdir([$this->storage . '/private', $this->storage . '/public']);

        foreach (['media_folder', 'media_asset', 'blog_post', 'blog_post_translation', 'mail_intent', 'mail_event', 'newsletter_campaign', 'messenger_messages', 'fixture_load'] as $table) {
            $this->before[$table] = (int) $this->em()->getConnection()->fetchOne('SELECT COUNT(*) FROM ' . $table);
        }
    }

    protected function tearDown(): void
    {
        new Filesystem()->remove($this->storage);
        parent::tearDown();
    }

    public function testRealVolumesStayProtectedDraftAndInertAndCompletedRerunsPreserveChanges(): void
    {
        $unchanged = $this->snapshot();
        $folderNodes = \count($this->service(Trees::class)->nodes(MediaFolder::TREE));
        $mailRecords = (int) $this->em()->getConnection()->fetchOne('SELECT COUNT(DISTINCT record_id) FROM mail_intent');
        $this->media()->preflight($this->plan(), new QaVolumeReadProgress($this->em()));
        $this->media()->load($this->plan(), $this->progress());
        $this->pages()->load($this->plan(), $this->progress());
        $rows = $this->plan()->inventories();
        self::assertSame(4, $this->addedRows('media_folder'));
        self::assertCount($folderNodes + 4, $this->service(Trees::class)->nodes(MediaFolder::TREE));
        self::assertSame(150, $this->addedRows('media_asset'));

        foreach (['broad' => 110, 'nested' => 40, 'empty' => 0] as $folder => $count) {
            self::assertSame($count, $this->em()->getRepository(MediaAsset::class)->count(['folder' => $this->plan()->uuid('folder', $folder)]));
        }

        foreach ($rows['asset'] as $index => $row) {
            $asset = $this->em()->find(MediaAsset::class, $row['id']);
            self::assertInstanceOf(MediaAsset::class, $asset);
            self::assertSame('ready', $asset->status);
            self::assertNull($asset->releasedProfile);
            self::assertNull($asset->toItem()['publicUrl']);
            self::assertSame($row['data']['mediaKey'], $asset->key);
            self::assertSame($asset->hash, hash_file('sha256', OriginalFile::path($this->storage, $asset->id, $asset->hash)));
            self::assertNotEmpty(new VerifiedMediaFiles($this->storage)->variants($asset->id, $asset->hash, $asset->variants));

            foreach (['title', 'alt', 'caption'] as $field) {
                self::assertSame(array_map(static fn (array $copy): string => $copy[$field], $this->plan()->metadata('asset', $index + 1)), $asset->{$field});
            }
        }
        self::assertSame(80, $this->em()->getRepository(Post::class)->count(['kind' => 'page', 'id' => array_column($rows['content'], 'id')]));
        self::assertSame(560, $this->addedRows('blog_post_translation'));
        $paths = $this->service(PageRoutes::class)->paths(true);
        $nodes = array_column($this->service(Trees::class)->nodes(NavigationEntry::TREE), 'parentId', 'id');
        self::assertSame($this->plan()->uuid('group', 'root'), $nodes[$this->plan()->uuid('group', 'nested')]);

        foreach ($rows['content'] as $index => $row) {
            $states = $this->service(LanguageStateStore::class)->states($row['id']);
            self::assertEqualsCanonicalizing(BlogContent::LOCALES, array_keys($states));
            self::assertNotNull($this->service(PageStore::class)->get($rows['placement'][$index]['id']));
            self::assertSame($this->plan()->uuid('group', 'nested'), $nodes[$rows['navigation'][$index]['id']]);
            self::assertArrayNotHasKey($rows['placement'][$index]['id'], $paths);

            foreach ($states as $locale => $state) {
                self::assertSame(LanguageStatus::Draft, $state->status);
                self::assertNull($state->publishedSnapshotId);
                self::assertNull($this->service(PageContent::class)->published($row['id'], $locale));
            }
        }
        self::assertSame($unchanged, $this->snapshot());
        self::assertSame(120, $this->addedRows('mail_intent'));
        self::assertSame($mailRecords + 120, (int) $this->em()->getConnection()->fetchOne('SELECT COUNT(DISTINCT record_id) FROM mail_intent'));
        self::assertSame(120, $this->addedRows('mail_event'));
        self::assertSame(0, $this->addedRows('newsletter_campaign'));
        self::assertSame(0, $this->addedRows('messenger_messages'));

        foreach ($this->em()->getRepository(MailIntent::class)->findBy(['id' => array_column($rows['intent'], 'id')]) as $intent) {
            self::assertContains($intent->status()->value, ['accepted', 'failed']);
            self::assertStringEndsWith('@example.invalid', $intent->address);
            self::assertStringStartsWith('[QA]', $intent->subject() ?? '');
            self::assertSame('failed' === $intent->status()->value ? [] : null, $intent->payload());
        }
        $edited = $this->em()->find(MediaAsset::class, $rows['asset'][0]['id']);
        self::assertNotNull($edited);
        $this->admin()->change($edited->id, ['version' => $edited->version, 'title' => (object) ['en' => 'Operator edit']]);
        $deleted = $this->em()->find(MediaAsset::class, $rows['asset'][1]['id']);
        self::assertNotNull($deleted);
        $this->admin()->change($deleted->id, null, $deleted->version, action: 'trash');
        $this->admin()->change($deleted->id, null, $deleted->version);
        $this->service(BlogRepository::class)->deletePost($rows['content'][0]['id']);
        $this->em()->flush();
        $this->media()->preflight($this->plan(), new QaVolumeReadProgress($this->em()));
        $this->media()->load($this->plan(), $this->progress());
        $this->pages()->load($this->plan(), $this->progress());
        self::assertSame('Operator edit', $edited->title['en']);
        self::assertNull($this->em()->find(MediaAsset::class, $deleted->id));
        self::assertNull($this->service(BlogRepository::class)->post($rows['content'][0]['id']));
        self::assertSame(149, $this->addedRows('media_asset'));
    }

    public function testConversionAndMetadataCommitGapsResumeOnlyReceiptOwnedRows(): void
    {
        $row = $this->plan()->inventories()['asset'][0];

        try {
            $this->media(true)->load($this->plan(), $this->progress());
            self::fail('Conversion interruption was ignored.');
        } catch (\RuntimeException $error) {
            self::assertSame('QA image conversion is incomplete.', $error->getMessage());
        }
        $asset = $this->em()->find(MediaAsset::class, $row['id']);
        self::assertNotNull($asset);
        self::assertSame('failed', $asset->status);
        $hash = $asset->hash;
        self::assertSame('in-progress', $this->progress()->state($row['key']));
        self::assertSame([], glob($this->storage . '/private/qa-input-*'));
        self::assertSame([], glob($this->storage . '/private/work/*'));
        $receipt = new FixtureLoad('qa-media-' . substr(hash('sha256', $row['id']), 0, 40));
        $stored = $this->em()->find(FixtureLoad::class, $receipt->id);
        self::assertNotNull($stored);

        try {
            $this->media(failRecovery: true)->load($this->plan(), $this->progress());
            self::fail('Recovery conversion failure was ignored.');
        } catch (\RuntimeException $error) {
            self::assertSame('QA image conversion is incomplete.', $error->getMessage());
        }
        $this->em()->refresh($asset);
        self::assertSame('failed', $asset->regeneration['status'] ?? null);
        self::assertSame('conversion_failed', $asset->regeneration['error'] ?? null);
        self::assertSame($hash, $asset->hash);
        self::assertNull($asset->releasedProfile);
        self::assertSame('in-progress', $this->progress()->state($row['key']));
        self::assertSame($stored, $this->em()->find(FixtureLoad::class, $receipt->id));
        self::assertSame(0, $this->addedRows('messenger_messages'));
        $this->em()->remove($stored);
        $this->em()->flush();

        try {
            $this->media()->preflight($this->plan(), new QaVolumeReadProgress($this->em()));
            self::fail('A reservation and matching bytes claimed an unowned row.');
        } catch (\DomainException) {
            self::assertSame('failed', $asset->status);
        }
        $this->em()->persist($receipt);
        $this->em()->flush();
        $original = OriginalFile::path($this->storage, $asset->id, $asset->hash);
        $bytes = file_get_contents($original);
        self::assertIsString($bytes);
        file_put_contents($original, $bytes . 'Changed original');

        try {
            $this->media()->preflight($this->plan(), new QaVolumeReadProgress($this->em()));
            self::fail('Changed original was accepted.');
        } catch (\DomainException $error) {
            self::assertSame('QA volume refused: interrupted original changed.', $error->getMessage());
        } finally {
            file_put_contents($original, $bytes);
        }
        $progress = $this->progress(function () use ($asset): void {
            if (null !== $asset->key) {
                throw new \RuntimeException('Interrupted after metadata commit.');
            }
        });

        try {
            $this->media()->load($this->plan(), $progress);
            self::fail('Metadata interruption was ignored.');
        } catch (\RuntimeException $error) {
            self::assertSame('Interrupted after metadata commit.', $error->getMessage());
        }
        self::assertSame('ready', $asset->status);
        self::assertSame($hash, $asset->hash);
        self::assertSame('in-progress', $progress->state($row['key']));
        $this->admin()->change($asset->id, ['version' => $asset->version, 'title' => (object) ['en' => 'Operator edit during interruption']]);
        $version = $asset->version;
        $this->em()->clear();
        $asset = $this->em()->find(MediaAsset::class, $row['id']);
        self::assertNotNull($asset);
        $anchor = $this->plan()->anchor;
        $this->plan = new QaVolumeReadProgress($this->em())->plan($anchor->modify('+1 year'));
        self::assertEquals($anchor, $this->plan()->anchor);
        $this->media()->load($this->plan(), $this->progress());
        self::assertSame($row['id'], $asset->id);
        self::assertSame('complete', $this->progress()->state($row['key']));
        self::assertSame($hash, $asset->hash);
        self::assertSame('Operator edit during interruption', $asset->title['en']);
        self::assertSame($version, $asset->version);
        self::assertSame(150, $this->addedRows('media_asset'));
        self::assertFalse(new QaVolumeReadProgress($this->em())->completed());
    }

    public function testInterruptedOwnedAssetRespectsMovesReleasesRekeysClearedKeysAndOperatorDeletion(): void
    {
        $row = $this->plan()->inventories()['asset'][0];

        try {
            $this->media()->load($this->plan(), $this->progress(function () use ($row): void {
                if (null !== $this->em()->find(MediaAsset::class, $row['id'])?->key) {
                    throw new \RuntimeException('Interrupted after metadata commit.');
                }
            }));
            self::fail('Interruption was ignored.');
        } catch (\RuntimeException $error) {
            self::assertSame('Interrupted after metadata commit.', $error->getMessage());
        }
        $this->em()->clear();
        $asset = $this->em()->find(MediaAsset::class, $row['id']);
        self::assertNotNull($asset);
        $folder = $asset->folder;

        foreach (['folder', 'releasedProfile', 'key', 'clearedKey'] as $field) {
            if ('releasedProfile' === $field) {
                $asset->decideRelease(new VerifiedMediaFiles($this->storage)->variants($asset->id, $asset->hash, $asset->variants), ['actor' => 'operator']);
            } elseif ('folder' === $field) {
                $asset->folder = null;
            } elseif ('key' === $field) {
                $asset->key = 'operator-change';
            } else {
                $this->admin()->change($asset->id, ['version' => $asset->version, 'key' => null, 'title' => (object) ['en' => 'Operator title'], 'alt' => (object) ['en' => 'Operator alt'], 'caption' => (object) ['en' => 'Operator caption']]);
            }
            $this->em()->flush();
            $stored = [$asset->key, $asset->title, $asset->alt, $asset->caption, $asset->version];

            foreach ([
                fn () => $this->media()->preflight($this->plan(), $this->progress()),
                fn () => $this->media()->load($this->plan(), $this->progress()),
            ] as $operation) {
                try {
                    $operation();
                    self::fail('Operator change during interruption was silently overwritten.');
                } catch (\DomainException $error) {
                    self::assertStringContainsString('Restore its protected state and original QA folder/key, or delete it through Media and rerun.', $error->getMessage());
                }
                $this->em()->refresh($asset);
                self::assertSame($stored, [$asset->key, $asset->title, $asset->alt, $asset->caption, $asset->version]);
                self::assertSame('in-progress', $this->progress()->state($row['key']));
            }
            $asset->folder = $folder;
            $asset->key = $row['data']['mediaKey'];
            $asset->decideRelease(null, ['actor' => 'operator']);
            $this->em()->flush();
        }
        self::assertSame($folder, $asset->folder);
        $this->admin()->change($asset->id, null, $asset->version, action: 'trash');
        $this->admin()->change($asset->id, null, $asset->version);
        $tombstone = $this->storage . '/private/tombstones/' . $asset->id . '.json';
        self::assertFileExists($tombstone);
        $this->media()->preflight($this->plan(), $this->progress());
        $this->media()->load($this->plan(), $this->progress());
        self::assertNull($this->em()->find(MediaAsset::class, $asset->id));
        self::assertSame('complete', $this->progress()->state($row['key']));
        self::assertSame(149, $this->addedRows('media_asset'));
        self::assertFileExists($tombstone);
    }

    public function testRecoveryResumesGenerationInterruptedImmediatelyAfterQueueFlush(): void
    {
        $row = $this->plan()->inventories()['asset'][0];

        try {
            $this->media(true)->load($this->plan(), $this->progress());
            self::fail('Initial conversion failure was ignored.');
        } catch (\RuntimeException $error) {
            self::assertSame('QA image conversion is incomplete.', $error->getMessage());
        }
        $asset = $this->em()->find(MediaAsset::class, $row['id']);
        self::assertNotNull($asset);
        $hash = $asset->hash;
        $listener = new readonly class($asset) {
            public function __construct(private MediaAsset $asset)
            {
            }

            public function postFlush(): void
            {
                if ('queued' === ($this->asset->regeneration['status'] ?? null)) {
                    throw new \RuntimeException('Interrupted after regeneration queue flush.');
                }
            }
        };
        $events = $this->em()->getEventManager();
        $events->addEventListener(['postFlush'], $listener);

        try {
            $this->media()->load($this->plan(), $this->progress());
            self::fail('Queue interruption was ignored.');
        } catch (\RuntimeException $error) {
            self::assertSame('Interrupted after regeneration queue flush.', $error->getMessage());
        } finally {
            $events->removeEventListener(['postFlush'], $listener);
        }
        $this->em()->clear();
        $asset = $this->em()->find(MediaAsset::class, $row['id']);
        self::assertNotNull($asset);
        self::assertSame('queued', $asset->regeneration['status'] ?? null);
        self::assertSame(0, $asset->regeneration['attempts'] ?? null);
        self::assertSame($this->plan()->anchor->getTimestamp() + 300, $asset->regeneration['retryAt'] ?? null);
        $generation = $asset->regeneration['generation'];
        $anchor = $this->plan()->anchor;
        $this->plan = new QaVolumeReadProgress($this->em())->plan($anchor->modify('+1 year'));
        self::assertEquals($anchor, $this->plan()->anchor);
        $this->media()->preflight($this->plan(), $this->progress());
        $this->media()->load($this->plan(), $this->progress());
        self::assertSame($generation, $asset->regeneration['generation'] ?? null);
        self::assertSame('succeeded', $asset->regeneration['status'] ?? null);
        self::assertSame(1, $asset->regeneration['attempts'] ?? null);
        self::assertSame('ready', $asset->status);
        self::assertSame($hash, $asset->hash);
        self::assertNull($asset->releasedProfile);
        self::assertSame('complete', $this->progress()->state($row['key']));
        self::assertNotEmpty(new VerifiedMediaFiles($this->storage)->variants($asset->id, $asset->hash, $asset->variants));
        self::assertSame(0, $this->addedRows('messenger_messages'));
    }

    public function testTreeCommitFailureRollsBackWholePageAndResumesWithoutRefilling(): void
    {
        $rows = $this->plan()->inventories()['content'];

        try {
            $this->pages()->load($this->plan(), $this->progress(function (): void {
                if (null !== $this->service(PageStore::class)->get($this->plan()->uuid('placement', '2'))) {
                    throw new \RuntimeException('Interrupted tree commit.');
                }
            }));
            self::fail('Tree interruption was ignored.');
        } catch (\RuntimeException $error) {
            self::assertSame('Interrupted tree commit.', $error->getMessage());
        }
        $this->service(ManagerRegistry::class)->resetManager();
        self::assertSame(1, $this->addedRows('blog_post'));
        self::assertSame('complete', new QaVolumeReadProgress($this->em())->state($rows[0]['key']));
        self::assertSame('planned', new QaVolumeReadProgress($this->em())->state($rows[1]['key']));
        self::assertNull($this->service(PageStore::class)->get($this->plan()->uuid('placement', '2')));
        $this->service(BlogRepository::class)->deletePost($rows[0]['id']);
        $this->em()->flush();
        $this->pages()->load($this->plan(), $this->progress());
        self::assertSame(79, $this->addedRows('blog_post'));
        self::assertNull($this->service(BlogRepository::class)->post($rows[0]['id']));
        self::assertSame(120, $this->addedRows('mail_intent'));
    }

    #[DataProvider('collisions')]
    public function testForeignFolderKeyIdAndRouteCollisionsRefuseWithoutReceipts(string $kind): void
    {
        $plan = $this->plan();
        $foreign = $plan->uuid('foreign', $kind);

        if ('folder' === $kind) {
            $this->em()->persist(new MediaFolder($foreign, null, $plan->labels('folder', 1)['en'], $plan->anchor));
        } elseif ('route' === $kind) {
            $entry = new NavigationEntry($foreign, ['en' => 'Foreign'], 'managed', $foreign);
            $this->service(PageStore::class)->run(fn () => $this->service(Trees::class)->run(NavigationEntry::TREE, function () use ($entry): void {
                $this->service(PageStore::class)->fence();
                $this->service(Trees::class)->insertChild(NavigationEntry::TREE, $entry->id);
                $this->service(NavigationStore::class)->save($entry);
                $this->service(PageStore::class)->save(new ManagedPage($entry->id, $entry->id, 'listing', $entry->labels, ['en' => ['slug' => $this->plan()->metadata('content', 1)['en']['slug'], 'automatic' => false]], null));
            }));
        } else {
            $asset = new MediaAsset('id' === $kind ? $plan->uuid('asset', '1') : $foreign, hash('sha256', 'foreign'));
            $asset->key = 'key' === $kind ? $plan->inventories()['asset'][0]['data']['mediaKey'] : null;
            $this->em()->persist($asset);
        }
        $this->em()->flush();

        try {
            if ('route' === $kind) {
                $this->pages()->preflight($plan, new QaVolumeReadProgress($this->em()));
            } else {
                $this->media()->preflight($plan, new QaVolumeReadProgress($this->em()));
            }
            self::fail('Foreign data was accepted.');
        } catch (\DomainException) {
            self::assertSame(0, $this->addedRows('fixture_load'));
            self::assertSame([], glob($this->storage . '/private/*'));
        }
    }

    /** @return iterable<array{string}> */
    public static function collisions(): iterable
    {
        foreach (['folder', 'key', 'id', 'route'] as $kind) {
            yield [$kind];
        }
    }

    public function testSyntheticContactConfirmationCannotBeResent(): void
    {
        $this->pages()->load($this->plan(), $this->progress());
        $intent = array_find($this->plan()->inventories()['intent'], static fn (array $row): bool => 'contact-confirmation' === $row['data']['occasion']);
        self::assertNotNull($intent);

        try {
            $this->service(ResendMail::class)->send($intent['id'], 1);
            self::fail('Synthetic source was resendable.');
        } catch (MailSourceVersionConflict $error) {
            self::assertSame('source_gone', $error->getMessage());
            self::assertSame(120, $this->addedRows('mail_intent'));
            self::assertSame(0, $this->addedRows('messenger_messages'));
        }
    }

    #[DataProvider('interruptedPaths')]
    public function testInterruptedDirectoryBeforeRowCommitRecoversOnlySafePaths(string $kind, bool $safe): void
    {
        $row = $this->plan()->inventories()['asset'][0];
        $progress = $this->progress();

        try {
            $progress->filesystem($row['key'], function () use ($row, $kind): never {
                $directory = $this->storage . '/private/' . $row['id'];

                if ('tombstone' === $kind) {
                    new Filesystem()->mkdir($this->storage . '/private/tombstones');
                    file_put_contents($this->storage . '/private/tombstones/' . $row['id'] . '.json', 'Foreign tombstone');
                } elseif ('input' === $kind) {
                    new Filesystem()->mkdir($this->storage . '/private/work/' . $row['id']);
                    file_put_contents($this->storage . '/private/work/' . $row['id'] . '/input.png', 'Interrupted input');
                } else {
                    mkdir($directory);

                    if ('symlink' === $kind) {
                        file_put_contents($this->storage . '/foreign.png', 'Foreign source');
                        symlink($this->storage . '/foreign.png', $directory . '/original.png');
                    } else {
                        file_put_contents($directory . '/' . $kind, 'Interrupted partial source');
                    }
                }

                throw new \RuntimeException('Interrupted before row commit.');
            }, static function (): void {});
            self::fail('Interruption was ignored.');
        } catch (\RuntimeException $error) {
            self::assertSame('Interrupted before row commit.', $error->getMessage());
        }
        self::assertNull($this->em()->find(MediaAsset::class, $row['id']));
        self::assertSame('in-progress', $progress->state($row['key']));

        if (!$safe) {
            $path = match ($kind) {
                'tombstone' => $this->storage . '/private/tombstones/' . $row['id'] . '.json',
                'symlink'   => $this->storage . '/private/' . $row['id'] . '/original.png',
                default     => $this->storage . '/private/' . $row['id'] . '/' . $kind,
            };
            $bytes = file_get_contents($path);
            self::assertIsString($bytes);

            foreach (['preflight', 'load'] as $operation) {
                try {
                    if ('preflight' === $operation) {
                        $this->media()->preflight($this->plan(), $progress);
                    } else {
                        $this->media()->load($this->plan(), $progress);
                    }
                    self::fail('Unsafe reserved path was accepted.');
                } catch (\DomainException) {
                    self::assertSame($bytes, file_get_contents($path));
                    self::assertNull($this->em()->find(MediaAsset::class, $row['id']));
                    self::assertSame('in-progress', $progress->state($row['key']));

                    if ('symlink' === $kind) {
                        self::assertTrue(is_link($path));
                        self::assertSame('Foreign source', file_get_contents($this->storage . '/foreign.png'));
                    }
                }
            }

            return;
        }
        $this->media()->preflight($this->plan(), $progress);
        $this->media()->load($this->plan(), $progress);
        self::assertSame('complete', $progress->state($row['key']));
        self::assertFileExists($this->storage . '/private/' . $row['id'] . '/original.png');
        self::assertFileDoesNotExist($this->storage . '/private/' . $row['id'] . '/original');
        self::assertSame([], glob($this->storage . '/private/qa-input-*'));
        self::assertSame([], glob($this->storage . '/private/work/*'));
    }

    /** @return iterable<string, array{string, bool}> */
    public static function interruptedPaths(): iterable
    {
        foreach (['original', 'original.png', 'input'] as $kind) {
            yield $kind => [$kind, true];
        }

        foreach (['foreign.txt', 'symlink', 'tombstone'] as $kind) {
            yield $kind => [$kind, false];
        }
    }

    private function em(): EntityManagerInterface
    {
        return $this->service(EntityManagerInterface::class);
    }

    private function addedRows(string $table): int
    {
        return (int) $this->em()->getConnection()->fetchOne('SELECT COUNT(*) FROM ' . $table) - $this->before[$table];
    }

    /** @template T of object
     * @param class-string<T> $class
     *
     * @return T */
    private function service(string $class): object
    {
        $service = self::getContainer()->get($class);

        if (!$service instanceof $class) {
            throw new \LogicException('Unexpected test service.');
        }

        return $service;
    }

    private function plan(): QaVolumePlan
    {
        return $this->plan ?? throw new \LogicException('Plan not initialized.');
    }

    private function progress(?\Closure $fence = null): QaVolumeProgress
    {
        $progress = new QaVolumeProgress($this->em(), $this->service(Transaction::class), $fence ?? static function (): void {});
        QaVolumeSession::start($progress, $this->plan(), $this->em());

        return $progress;
    }

    private function admin(?MediaWriteLock $lock = null): MediaAdmin
    {
        return new DoctrineMediaAdmin($this->em(), $lock ?? new MediaWriteLock($this->storage), [], $this->storage, new NullLogger(), StorageRecords::at($this->em(), $this->storage), \App\Tests\Support\MediaNames::plain());
    }

    private function media(bool $fail = false, bool $failRecovery = false): QaVolumeMedia
    {
        $bus = $this->createMock(MessageBusInterface::class);
        $bus->expects(self::never())->method('dispatch');
        $lock = new MediaWriteLock($this->storage);
        $verified = new VerifiedMediaFiles($this->storage);
        $pipeline = new MediaPipeline($this->em(), $bus, new GdConversion($fail ? 0.000001 : 30), $lock, $this->storage, $this->service(SiteBrandReader::class), $this->service(Clock::class), StorageRecords::at($this->em(), $this->storage), $this->service(Transaction::class), new NullLogger());
        $regenerator = new MediaRegenerator($this->em(), $bus, new GdConversion($failRecovery ? 0.000001 : 30), $lock, $verified, $this->storage, $this->service(Clock::class));

        return new QaVolumeMedia($this->em(), $this->service(Trees::class), $lock, $pipeline, $regenerator, $this->admin($lock), $verified, $this->storage);
    }

    private function pages(): QaVolumePages
    {
        return new QaVolumePages($this->em(), $this->service(BlogRepository::class), $this->service(LanguageStateStore::class), $this->service(PageContentLifecycle::class), $this->service(PageStore::class), $this->service(NavigationStore::class), $this->service(NavigationRoots::class), $this->service(Trees::class), $this->service(PageRoutes::class), new QaVolumeMail());
    }

    /** @return array<string, list<array<string, mixed>>> */
    private function snapshot(): array
    {
        $snapshot = [];

        foreach (['settings', 'operators', 'app_user', 'mail_account', 'navigation_entry'] as $table) {
            $snapshot[$table] = $this->em()->getConnection()->fetchAllAssociative('SELECT * FROM ' . $table . ' ORDER BY id');
        }
        // Only the pre-existing navigation must remain byte-for-byte unchanged.
        $rows = $this->plan()->inventories();
        $ids = [...array_column($rows['group'], 'id'), ...array_column($rows['navigation'], 'id')];
        $snapshot['navigation_entry'] = array_values(array_filter($snapshot['navigation_entry'], static fn (array $row): bool => !\in_array($row['id'], $ids, true)));

        return $snapshot;
    }
}
