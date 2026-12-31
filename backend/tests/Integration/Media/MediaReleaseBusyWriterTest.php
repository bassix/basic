<?php

declare(strict_types=1);

namespace App\Tests\Integration\Media;

use App\Core\Media\Application\MediaWriteLock;
use App\Core\Media\Domain\MediaAsset;
use App\Core\Media\Domain\MediaFolder;
use App\Core\Media\Infrastructure\DoctrineMediaRelease;
use App\Core\Media\Infrastructure\VerifiedMediaFiles;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Infrastructure\Persistence\DoctrineTransaction;
use App\Tests\Support\MediaLockFixture;
use Doctrine\DBAL\DriverManager;
use Doctrine\ORM\EntityManager;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\Tools\SchemaTool;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Filesystem\Filesystem;
use Symfony\Component\Process\Process;
use Symfony\Component\Uid\Uuid;

/**
 * The demo import released an image while the worker held the write lock of the SQLite file and failed with
 * `store_unavailable` (#1537): a deferred transaction that has read cannot upgrade to a writer while another writer is
 * active, and SQLite refuses that at once, without waiting for the busy timeout. The release takes the write lock
 * from its first statement instead, so it waits for the writer.
 */
#[Group('serial')]
final class MediaReleaseBusyWriterTest extends KernelTestCase
{
    public function testAReleaseWaitsForAnActualConcurrentSqliteWriterInsteadOfFailingWithStoreUnavailable(): void
    {
        $storage = MediaLockFixture::createDirectory();
        $files = new Filesystem();
        $database = $storage . '/fixture.sqlite';
        $original = (string) file_get_contents(dirname(__DIR__, 2) . '/Fixtures/media/polyglot.png');
        $hash = hash('sha256', $original);
        $id = Uuid::v7()->toRfc4122();
        $directory = $storage . '/public/' . $id . '/v1-' . $hash;
        $files->mkdir([$directory, $storage . '/private/' . $id]);
        file_put_contents($storage . '/private/' . $id . '/original', $original);
        $image = imagecreatefromstring($original);
        self::assertNotFalse($image);
        imagewebp($image, $directory . '/8.webp', 65);

        $em = new EntityManager(DriverManager::getConnection(['driver' => 'pdo_sqlite', 'path' => $database]), self::getContainer()->get(EntityManagerInterface::class)->getConfiguration());
        new SchemaTool($em)->createSchema([$em->getClassMetadata(MediaFolder::class), $em->getClassMetadata(MediaAsset::class)]);
        $asset = new MediaAsset($id, $hash);
        $asset->filename = 'busy.png';
        $asset->alt = ['en' => 'A busy harbour'];
        $asset->originalBytes = strlen($original);
        $asset->mime = 'image/png';
        $asset->width = 8;
        $asset->height = 8;
        $asset->addVariant(8, 8, (int) filesize($directory . '/8.webp'));
        $asset->markReady();
        $em->persist($asset);
        $em->flush();
        $native = $em->getConnection()->getNativeConnection();
        self::assertInstanceOf(\PDO::class, $native);
        $native->setAttribute(\PDO::ATTR_TIMEOUT, 10);
        $release = new DoctrineMediaRelease($em, new MediaWriteLock($storage), new VerifiedMediaFiles($storage), self::getContainer()->get(Clock::class), new DoctrineTransaction($em), \App\Tests\Support\StorageRecords::at($em, $storage));
        $writer = new Process([PHP_BINARY, '-r', '$db = new PDO("sqlite:" . $argv[1]); $db->exec("BEGIN IMMEDIATE"); echo "locked\n"; fflush(STDOUT); usleep(800000); $db->exec("COMMIT");', $database]);

        try {
            $writer->start();
            self::assertTrue($writer->waitUntil(static fn (string $type, string $output): bool => str_contains($output, "locked\n")));
            $start = hrtime(true);
            $item = $release->change($id, ['version' => 1, 'released' => true], 'fixture:busy');
            $waited = (hrtime(true) - $start) / 1e9;

            self::assertSame('public', $item['releaseState'] ?? null, 'The image is released.');
            self::assertGreaterThan(0.3, $waited, 'The release waited for the writer.');
            self::assertLessThan(8, $waited);
            $writer->wait();
            self::assertSame(0, $writer->getExitCode(), $writer->getErrorOutput());
        } finally {
            if ($writer->isRunning()) {
                $writer->stop(0);
            }

            $em->getConnection()->close();
            $files->remove($storage);
        }
    }
}
