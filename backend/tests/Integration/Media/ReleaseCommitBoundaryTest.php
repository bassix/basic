<?php

declare(strict_types=1);

namespace App\Tests\Integration\Media;

use App\Tests\Support\WorkerStorage;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\DriverManager;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Filesystem\Filesystem;
use Symfony\Component\Process\Exception\ProcessSignaledException;
use Symfony\Component\Process\Process;
use Symfony\Component\Uid\Uuid;

/** Real committed connections and process deaths; no host-power-loss or filesystem durability claim. */
#[Group('serial')]
final class ReleaseCommitBoundaryTest extends KernelTestCase
{
    public function testProcessDeathBeforeAndAfterCommitNeverExposesAHalfGrant(): void
    {
        self::bootKernel();
        $db = DriverManager::getConnection(self::getContainer()->get(Connection::class)->getParams());
        $id = Uuid::v7()->toRfc4122();
        $project = dirname(__DIR__, 3);
        $script = $project . '/tests/Support/media-release-commit.php';
        $directory = WorkerStorage::media() . '/public/' . $id;

        try {
            $seed = new Process([PHP_BINARY, $script, 'seed', $id], $project, timeout: 20);
            $seed->run();
            self::assertSame(0, $seed->getExitCode(), $seed->getErrorOutput());

            foreach (['before', 'after'] as $boundary) {
                $process = new Process([PHP_BINARY, $script, $boundary, $id], $project, timeout: 20);

                try {
                    $process->run();
                } catch (ProcessSignaledException $error) {
                    self::assertSame(SIGKILL, $error->getProcess()->getTermSignal());
                }
                self::assertNotSame(0, $process->getExitCode());
                $row = $db->createQueryBuilder()->select('version', 'release_revision', 'released_profile', 'released_variants', 'release_evidence')->from('media_asset')->where('id = :id')->setParameter('id', $id)->executeQuery()->fetchAssociative();
                self::assertIsArray($row);

                if ('before' === $boundary) {
                    self::assertSame(1, (int) $row['version']);
                    self::assertSame(0, (int) $row['release_revision']);
                    self::assertNull($row['released_profile']);
                    self::assertNull($row['released_variants']);
                    self::assertNull($row['release_evidence']);
                } else {
                    self::assertSame(2, (int) $row['version']);
                    self::assertSame(1, (int) $row['release_revision']);
                    self::assertSame('v1-' . str_repeat('a', 64), $row['released_profile']);
                    self::assertNotNull($row['released_variants']);
                    self::assertNotNull($row['release_evidence']);
                }
            }
        } finally {
            $db->createQueryBuilder()->delete('media_asset')->where('id = :id')->setParameter('id', $id)->executeStatement();
            $db->close();
            new Filesystem()->remove($directory);
        }
    }
}
