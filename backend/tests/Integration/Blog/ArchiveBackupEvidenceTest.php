<?php

declare(strict_types=1);

namespace App\Tests\Integration\Blog;

use App\Core\Blog\Application\Upgrade\BackupRefused;
use App\Core\Blog\Infrastructure\ArchiveBackupEvidence;
use App\Tests\Support\FixedClock;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Platforms\PostgreSQLPlatform;
use Doctrine\DBAL\Platforms\SQLitePlatform;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;

/** The evidence of R-32-71 inside the PHP container: a fresh `bin/backup.sh` archive of this engine and schema, nothing else. */
final class ArchiveBackupEvidenceTest extends KernelTestCase
{
    private string $dir = '';

    #[\Override]
    protected function setUp(): void
    {
        $this->dir = sys_get_temp_dir() . '/basic-backup-evidence-' . bin2hex(random_bytes(4));
        mkdir($this->dir, 0o700);
    }

    #[\Override]
    protected function tearDown(): void
    {
        foreach (new \DirectoryIterator($this->dir) as $file) {
            if ($file->isFile()) {
                unlink($file->getPathname());
            }
        }
        rmdir($this->dir);
    }

    public function testAFreshArchiveOfThisSchemaIsEvidence(): void
    {
        $this->archive('20310304T093000Z', ['finished_at' => '2031-03-04T09:30:00Z']);
        $this->archive('20310301T093000Z', ['finished_at' => '2031-03-01T09:30:00Z']);

        self::assertSame($this->archiveName('20310304T093000Z'), $this->evidence()->verified(), 'The newest archive decides.');
    }

    public function testAnArchiveCountsOnlyWithTheChecksumItWasWrittenWith(): void
    {
        $this->archive('20310304T093000Z', ['finished_at' => '2031-03-04T09:30:00Z']);
        $name = $this->archiveName('20310304T093000Z');
        $path = $this->dir . '/' . $name;
        $whole = (string) file_get_contents($path);
        $note = (string) file_get_contents($path . '.sha256');
        self::assertSame($name, $this->evidence()->verified());

        file_put_contents($path, substr($whole, 0, -1) . \chr(\ord($whole[-1]) ^ 1));
        self::assertSame(\strlen($whole), \strlen((string) file_get_contents($path)));
        $this->refused('differs from its checksum');

        unlink($path . '.sha256');
        file_put_contents($path, substr($whole, 0, -1));
        $this->refused('no readable checksum');

        file_put_contents($path, $whole);
        $this->refused('Run bin/backup.sh --container again');

        file_put_contents($path . '.sha256', '# bytes ' . \strlen($whole) . "\n");
        $this->refused('no readable checksum');

        file_put_contents($path . '.sha256', $note);
        self::assertSame($name, $this->evidence()->verified());
    }

    public function testNothingToShowIsRefused(): void
    {
        $this->refused('No ' . $this->engineName() . ' backup archive found');
    }

    public function testAStaleAForeignOrAnOutdatedSchemaArchiveIsRefused(): void
    {
        $this->archive('20310304T080000Z', ['finished_at' => '2031-03-04T08:00:00Z']);
        $this->refused('older than 60 minutes');

        $this->archive('20310304T093000Z', ['finished_at' => '2031-03-04T09:30:00Z', 'doctrine_migration' => 'DoctrineMigrations\Core\Version20200101000000']);
        $this->refused('before the latest migration');

        $this->archive('20310304T094000Z', ['finished_at' => '2031-03-04T09:40:00Z', 'generator' => 'something else']);
        $this->refused('not a manifest of bin/backup.sh');
    }

    private function engineName(): string
    {
        self::bootKernel();
        $platform = self::getContainer()->get(Connection::class)->getDatabasePlatform();

        return $platform instanceof SQLitePlatform ? 'sqlite' : ($platform instanceof PostgreSQLPlatform ? 'postgres' : 'mariadb');
    }

    private function refused(string $message): void
    {
        try {
            $this->evidence()->verified();
            self::fail('A refusal was expected.');
        } catch (BackupRefused $refused) {
            self::assertStringContainsString($message, $refused->getMessage());
        }
    }

    private function evidence(): ArchiveBackupEvidence
    {
        self::bootKernel();

        return new ArchiveBackupEvidence(self::getContainer()->get(Connection::class), new FixedClock('2031-03-04 10:00:00'), $this->dir);
    }

    private function archiveName(string $stamp): string
    {
        return 'basic-backup-' . $stamp . '-' . $this->engineName() . '.tar.gz';
    }

    /** @param array<string, mixed> $manifest */
    private function archive(string $stamp, array $manifest): void
    {
        self::bootKernel();
        $latest = self::getContainer()->get(Connection::class)->fetchOne('SELECT MAX(version) FROM doctrine_migration_versions');
        $manifest += ['generator' => 'basic bin/backup.sh', 'engine' => $this->engineName(), 'doctrine_migration' => $latest, 'files' => []];
        $tar = new \PharData($this->dir . '/' . $stamp . '.tar');
        $tar->addFromString('manifest.json', json_encode($manifest, \JSON_THROW_ON_ERROR));
        $tar->addFromString('db/database.sqlite', 'x');
        $tar->compress(\Phar::GZ);
        unset($tar);
        unlink($this->dir . '/' . $stamp . '.tar');
        rename($this->dir . '/' . $stamp . '.tar.gz', $this->dir . '/' . $this->archiveName($stamp));
        $path = $this->dir . '/' . $this->archiveName($stamp);
        file_put_contents($path . '.sha256', hash_file('sha256', $path) . '  ' . basename($path) . "\n# bytes " . filesize($path) . "\n");
    }
}
