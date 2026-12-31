<?php

declare(strict_types=1);

namespace App\Tests\Integration\Media;

use App\Core\Media\Application\MediaWriteLock;
use App\Core\Media\Domain\MediaAsset;
use App\Core\Media\Domain\MediaFolder;
use App\Core\Media\Infrastructure\DoctrineMediaAdmin;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Tests\Support\MediaLockFixture;
use App\Tests\Support\StorageRecords;
use Doctrine\DBAL\DriverManager;
use Doctrine\ORM\EntityManager;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\Tools\SchemaTool;
use PHPUnit\Framework\Attributes\Group;
use Psr\Log\NullLogger;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Filesystem\Filesystem;
use Symfony\Component\Process\InputStream;
use Symfony\Component\Process\Process;
use Symfony\Component\Uid\Uuid;

#[Group('serial')]
final class MediaBulkContentionTest extends KernelTestCase
{
    public function testAnActualConcurrentSqliteWriterReturnsRetryableFailureThenTheSameBatchSucceeds(): void
    {
        $storage = MediaLockFixture::createDirectory();
        $files = new Filesystem();
        $database = $storage . '/fixture.sqlite';
        $configuration = self::getContainer()->get(EntityManagerInterface::class)->getConfiguration();
        $em = new EntityManager(DriverManager::getConnection(['driver' => 'pdo_sqlite', 'path' => $database]), $configuration);
        new SchemaTool($em)->createSchema([$em->getClassMetadata(MediaFolder::class), $em->getClassMetadata(MediaAsset::class)]);
        $folder = new MediaFolder(Uuid::v7()->toRfc4122(), null, 'Destination', new \DateTimeImmutable());
        $asset = new MediaAsset(Uuid::v7()->toRfc4122(), str_repeat('a', 64));
        $em->persist($folder);
        $em->persist($asset);
        $em->flush();
        $original = $storage . '/private/' . $asset->id . '/original';
        $files->dumpFile($original, 'synthetic immutable original');
        $hash = hash_file('sha256', $original);
        $db = $em->getConnection();
        $native = $db->getNativeConnection();
        self::assertInstanceOf(\PDO::class, $native);
        $native->setAttribute(\PDO::ATTR_TIMEOUT, 0);
        $input = new InputStream();
        $writer = new Process([PHP_BINARY, '-r', '$db = new PDO("sqlite:" . $argv[1]); $db->exec("BEGIN IMMEDIATE"); echo "locked\n"; fflush(STDOUT); fgets(STDIN); $db->exec("ROLLBACK");', $database], input: $input, timeout: 10);
        $body = ['action' => 'move', 'ids' => [$asset->id], 'versions' => (object) [$asset->id => 1], 'folderId' => $folder->id];

        try {
            $writer->start();
            self::assertTrue($writer->waitUntil(static fn (string $type, string $output): bool => str_contains($output, "locked\n")));
            $start = hrtime(true);

            try {
                new DoctrineMediaAdmin($em, new MediaWriteLock($storage), [], $storage, new NullLogger(), StorageRecords::at($em, $storage), \App\Tests\Support\MediaNames::plain())->bulk($body);
                self::fail('The independent writer must prevent this transaction from upgrading.');
            } catch (Rejected $error) {
                self::assertSame(Rejection::StoreUnavailable, $error->reason);
                self::assertSame(503, $error->reason->status());
                self::assertSame(1, $error->retryAfter);
            }
            self::assertLessThan(2, (hrtime(true) - $start) / 1e9, 'A busy writer returns a bounded retry response.');
            self::assertSame(['folder_id' => null, 'version' => 1], $db->fetchAssociative('SELECT folder_id, version FROM media_asset WHERE id = ?', [$asset->id]));
            self::assertSame($hash, hash_file('sha256', $original));
            $input->write("release\n");
            $input->close();
            $writer->wait();
            self::assertSame(0, $writer->getExitCode(), $writer->getErrorOutput());
            $db->close();
            $em = new EntityManager(DriverManager::getConnection(['driver' => 'pdo_sqlite', 'path' => $database]), $configuration);
            $result = new DoctrineMediaAdmin($em, new MediaWriteLock($storage), [], $storage, new NullLogger(), StorageRecords::at($em, $storage), \App\Tests\Support\MediaNames::plain())->bulk($body);
            self::assertSame([$asset->id], array_column($result['items'], 'id'));
            self::assertSame([$folder->id, 2], [$result['items'][0]['folderId'], $result['items'][0]['version']]);
            self::assertSame($hash, hash_file('sha256', $original));
        } finally {
            if ($writer->isRunning()) {
                $writer->stop();
            }
            $em->getConnection()->close();
            $files->remove($storage);
        }
    }
}
