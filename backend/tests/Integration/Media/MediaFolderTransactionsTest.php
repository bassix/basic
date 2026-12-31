<?php

declare(strict_types=1);

namespace App\Tests\Integration\Media;

use App\Core\Media\Application\MediaWriteLock;
use App\Core\Media\Domain\MediaAsset;
use App\Core\Media\Domain\MediaFolder;
use App\Core\Media\Infrastructure\DoctrineMediaAdmin;
use App\Core\Media\Infrastructure\DoctrineMediaFolders;
use App\Core\Media\Infrastructure\FolderLookup;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\Trees;
use App\Core\Shared\Infrastructure\Persistence\DbalTreeStore;
use App\Core\Shared\Infrastructure\Persistence\DoctrineTransaction;
use App\Tests\Support\StorageRecords;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\DriverManager;
use Doctrine\DBAL\Logging\Middleware;
use Doctrine\ORM\EntityManager;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\Events;
use PHPUnit\Framework\Attributes\Group;
use Psr\Log\AbstractLogger;
use Psr\Log\NullLogger;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Filesystem\Filesystem;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Lock\Store\FlockStore;
use Symfony\Component\Process\InputStream;
use Symfony\Component\Process\Process;
use Symfony\Component\Uid\Uuid;

/** Separate committed connections exercise the actual consumer transaction on every supported engine. */
#[Group('critical')]
#[Group('serial')]
final class MediaFolderTransactionsTest extends KernelTestCase
{
    private string $storage = '';

    /** @var list<string> */
    private array $ids = [];

    /** @var list<string> */
    private array $assets = [];

    protected function setUp(): void
    {
        $this->storage = dirname(__DIR__, 3) . '/var/folder-transactions-' . bin2hex(random_bytes(6));
        new Filesystem()->mkdir($this->storage);
    }

    protected function tearDown(): void
    {
        [$em, $folders] = $this->services();

        foreach ($this->assets as $asset) {
            $em->getConnection()->delete('media_asset', ['id' => $asset]);
        }
        $rows = array_map($folders->read(...), $this->ids);
        usort($rows, static fn (array $a, array $b): int => $b['depth'] <=> $a['depth']);

        foreach ($rows as $row) {

            // Only this test's committed identities are removed; children are deleted first.
            $folders->change($row['id'], null, $row['version']);
        }
        $em->getConnection()->close();
        new Filesystem()->remove($this->storage);
        parent::tearDown();
    }

    public function testTwoProcessesUsingOneExpectedRevisionHaveOneWinnerAndKeepTheWholeSubtree(): void
    {
        [$em, $folders, $trees] = $this->services();
        $a = $this->create($folders, 'Source');
        $b = $this->create($folders, 'Destination B');
        $c = $this->create($folders, 'Destination C');
        $child = $this->create($folders, 'Child', $a['id']);
        $revision = $folders->read($a['id'])['revision'];
        $processes = [];
        $inputs = [];
        $project = dirname(__DIR__, 3);

        try {
            foreach ([$b, $c] as $destination) {
                $input = new InputStream();
                $process = new Process([PHP_BINARY, $project . '/tests/Support/media-folder-contender.php', $this->storage, $a['id'], $destination['id'], (string) $revision], $project, [
                    'APP_ENV' => 'test', 'DB' => (string) $_SERVER['DB'], 'DATABASE_URL' => (string) $_SERVER['DATABASE_URL'],
                ], $input, 30);
                $process->start();
                $processes[] = $process;
                $inputs[] = $input;
                self::assertTrue($process->waitUntil(static fn (string $type, string $output): bool => str_contains($output, "ready\n")), $process->getErrorOutput());
            }

            foreach ($inputs as $input) {
                $input->write("start\n");
                $input->close();
            }
            $statuses = [];

            foreach ($processes as $process) {
                $process->wait();
                self::assertSame(0, $process->getExitCode(), $process->getErrorOutput());
                $statuses[] = (int) substr(trim($process->getOutput()), -3);
            }
            sort($statuses);
            self::assertSame([200, 409], $statuses);
            $em->clear();
            $moved = $folders->read($a['id']);
            self::assertContains($moved['parentId'], [$b['id'], $c['id']]);
            self::assertSame($revision + 1, $moved['revision']);
            self::assertSame([$moved['parentId'], $a['id'], $child['id']], array_column($folders->read($child['id'])['breadcrumbs'], 'id'));
            self::assertSame([], $trees->check(MediaFolder::TREE));
        } finally {
            foreach ($processes as $process) {
                if ($process->isRunning()) {
                    $process->stop();
                }
            }
            $em->getConnection()->close();
        }
    }

    public function testFailureAfterTreeWriteRollsBackMetadataBoundsRevisionAndReleasesLocks(): void
    {
        [$em, $folders] = $this->services();
        $a = $this->create($folders, 'Source');
        $b = $this->create($folders, 'Destination');
        $revision = $folders->read($a['id'])['revision'];
        $before = $this->snapshot($em);
        $em->getEventManager()->addEventListener([Events::onFlush], new class() {
            public function onFlush(): never
            {
                throw new \RuntimeException('Synthetic failure after structural persistence.');
            }
        });

        try {
            $folders->move($a['id'], ['revision' => $revision, 'targetId' => $b['id'], 'position' => 'inside']);
            self::fail('The injected failure must abort the consumer transaction.');
        } catch (\RuntimeException $error) {
            self::assertSame('Synthetic failure after structural persistence.', $error->getMessage());
        }
        self::assertSame($before, $this->snapshot($em));
        $em->getConnection()->close();
        [$fresh, $retry, $trees] = $this->services();
        $result = $retry->move($a['id'], ['revision' => $revision, 'targetId' => $b['id'], 'position' => 'inside']);
        self::assertSame($b['id'], $result['parentId']);
        self::assertSame([], $trees->check(MediaFolder::TREE));
        $fresh->getConnection()->close();
    }

    public function testSubtreeListingNeverMixesTwoTreeStatesWhenAMoveCommitsMidRead(): void
    {
        [$em, $folders] = $this->services();
        [$source, $moved] = $this->listingFixture($em, $folders);
        $reader = $this->midReadMover($em, $folders, $moved, 1);

        // The move commits between the count and the page statement: the first pass is discarded and re-read.
        $page = $reader($source['id']);

        self::assertSame(['kept'], array_map(static fn (array $item): string => $item['filename'], $page['items']));
        self::assertSame(1, $page['total']);
        self::assertSame($source['id'], $page['items'][0]['folderPath'][0]['id']);
    }

    public function testListingAnswersRetryableInsteadOfAMixedPageWhenMovesKeepCommitting(): void
    {
        [$em, $folders] = $this->services();
        [$source, $moved] = $this->listingFixture($em, $folders);
        $reader = $this->midReadMover($em, $folders, $moved, 99);

        try {
            $reader($source['id']);
            self::fail('A page built across changing tree states must not be returned.');
        } catch (Rejected $rejected) {
            self::assertSame(Rejection::StoreUnavailable, $rejected->reason);
            self::assertSame(1, $rejected->retryAfter);
        }
    }

    /** @return array{array<string, mixed>, array<string, mixed>} */
    private function listingFixture(EntityManager $em, DoctrineMediaFolders $folders): array
    {
        $source = $this->create($folders, 'Listing');
        $kept = $this->create($folders, 'Kept', $source['id']);
        $moved = $this->create($folders, 'Leaves', $source['id']);

        foreach ([[$kept, 'kept'], [$moved, 'leaves']] as [$row, $name]) {
            $asset = new MediaAsset(Uuid::v7()->toRfc4122(), hash('sha256', $name . $this->storage));
            $asset->filename = $name;
            $asset->folder = $em->find(MediaFolder::class, $row['id']);
            $em->persist($asset);
            $this->assets[] = $asset->id;
        }
        $em->flush();

        return [$source, $moved];
    }

    /**
     * A reader on its own connection that moves the folder on the writer once per page statement, at most `$times`.
     *
     * @param array<string, mixed> $moved
     */
    private function midReadMover(EntityManager $writer, DoctrineMediaFolders $folders, array $moved, int $times): \Closure
    {
        $trigger = new class() extends AbstractLogger {
            public ?\Closure $move = null;

            public function log($level, string|\Stringable $message, array $context = []): void
            {
                $sql = (string) ($context['sql'] ?? '');

                if (str_contains($sql, 'media_asset') && str_contains($sql, 'LIMIT') && $this->move instanceof \Closure) {
                    ($this->move)();
                }
            }
        };
        $base = $writer->getConnection();
        $reader = new EntityManager(new Connection($base->getParams(), new Middleware($trigger)->wrap($base->getDriver())), $writer->getConfiguration());
        $admin = new DoctrineMediaAdmin($reader, new MediaWriteLock($this->storage), [], $this->storage, new NullLogger(), StorageRecords::at($reader, $this->storage), \App\Tests\Support\MediaNames::plain());
        $done = 0;
        $trigger->move = function () use ($folders, $moved, $times, &$done): void {
            if ($done >= $times) {
                return;
            }
            // Alternate between "inside" and "after the parent": the leaving folder lands in the root, then back.
            $row = $folders->read($moved['id']);
            $parent = $row['parentId'];
            ++$done;
            $folders->move($moved['id'], null === $parent
                ? ['revision' => $row['revision'], 'targetId' => $moved['parentId'], 'position' => 'inside']
                : ['revision' => $row['revision'], 'targetId' => $parent, 'position' => 'after']);
        };

        return static fn (string $folder): array => $admin->read(null, '', 1, 20, false, 'date', 'desc', $folder, 'subtree');
    }

    /** @return array{EntityManager, DoctrineMediaFolders, Trees} */
    private function services(): array
    {
        $base = self::getContainer()->get(EntityManagerInterface::class);
        $em = new EntityManager(DriverManager::getConnection($base->getConnection()->getParams()), $base->getConfiguration());
        $trees = new Trees(new DbalTreeStore($em, new DoctrineTransaction($em), new LockFactory(new FlockStore($this->storage))));

        return [$em, new DoctrineMediaFolders($em, new MediaWriteLock($this->storage), new FolderLookup($em), self::getContainer()->get(Clock::class), $trees, StorageRecords::at($em, $this->storage)), $trees];
    }

    /** @return array<string, mixed> */
    private function create(DoctrineMediaFolders $folders, string $name, ?string $parent = null): array
    {
        $row = $folders->change(null, ['name' => $name . '-' . basename($this->storage), 'parentId' => $parent]);
        self::assertIsArray($row);
        $this->ids[] = $row['id'];

        return $row;
    }

    /** @return array<string, mixed> */
    private function snapshot(EntityManager $em): array
    {
        $db = $em->getConnection();

        return ['folders' => $db->fetchAllAssociative('SELECT * FROM media_folder ORDER BY id'), 'nodes' => $db->fetchAllAssociative('SELECT * FROM tree_node ORDER BY id'), 'revision' => $db->fetchOne('SELECT revision FROM tree_key WHERE tree_key = ?', [MediaFolder::TREE])];
    }
}
