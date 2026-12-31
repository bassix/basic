<?php

declare(strict_types=1);

namespace App\Tests\Unit\Fixtures;

use App\Core\Fixtures\DemoBackupFailed;
use App\Core\Fixtures\RuntimeDemoBackup;
use App\Core\Media\Application\MediaWriteLock;
use Doctrine\DBAL\Connection;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class RuntimeDemoBackupTest extends TestCase
{
    private string $project = '';

    protected function setUp(): void
    {
        $this->project = realpath(sys_get_temp_dir()) . '/demo-backup-test-' . bin2hex(random_bytes(8));
        mkdir($this->project, 0o700);
        mkdir($this->project . '/bin');
        mkdir($this->project . '/backend/var/data/backups', 0o700, true);
    }

    protected function tearDown(): void
    {
        $files = new \RecursiveIteratorIterator(new \RecursiveDirectoryIterator($this->project, \FilesystemIterator::SKIP_DOTS), \RecursiveIteratorIterator::CHILD_FIRST);

        foreach ($files as $file) {
            $file->isDir() ? rmdir($file->getPathname()) : unlink($file->getPathname());
        }
        rmdir($this->project);
    }

    public function testCredentialsTravelOnlyInTheEnvironmentAndThePublishedPathIsReturned(): void
    {
        file_put_contents($this->project . '/bin/backup.sh', <<<'SH'
            set -eu
            printf '%s\n' "$*" > arguments
            printf '%s\n' "$MEDIA_LOCK_DIR" > lock-directory
            test "$DB_PASSWORD" = 'test-only-private-demo-canary'
            test "$DB_USER" = 'test-only-user'
            test "$DB_NAME" = 'target_database'
            test "$DB_HOST" = 'target.example.invalid'
            result=''
            while [ $# -gt 0 ]; do
              if [ "$1" = --result-file ]; then result=$2; break; fi
              shift
            done
            printf 'test-only-archive' > "$BACKUP_DIR/backup.tar.gz"
            printf '%s\n' "$BACKUP_DIR/backup.tar.gz" > "$result"
            SH);
        $path = $this->backup()->create('mariadb', 'target_database');
        self::assertSame(realpath($this->project) . '/backend/var/data/backups/backup.tar.gz', $path);
        $args = file_get_contents($this->project . '/arguments');
        self::assertIsString($args);
        self::assertStringNotContainsString('test-only-private-demo-canary', $args);
        self::assertStringNotContainsString('test-only-user', $args);
        self::assertStringContainsString('--runtime --db mariadb', $args);
        self::assertSame($this->project . "/resolved-locks\n", file_get_contents($this->project . '/lock-directory'));
    }

    public function testClientErrorsAreWithheldAndNoBackupIsAccepted(): void
    {
        file_put_contents($this->project . '/bin/backup.sh', 'echo "$DB_PASSWORD" >&2; echo "backup: unrecognised $DB_PASSWORD" >&2; exit 1');

        try {
            $this->backup()->create('mariadb', 'target_database');
            self::fail('A failing backup must not be accepted.');
        } catch (DemoBackupFailed $failure) {
            self::assertSame('Backup did not complete.', $failure->getMessage());
            self::assertSame('the backup script exited with code 1 and gave no known cause', $failure->cause);
            self::assertStringNotContainsString('test-only-private-demo-canary', $failure->cause . $failure->getMessage());
        }
    }

    public function testAFailingBackupNamesItsCauseAndNeverItsSecrets(): void
    {
        // The tool output carries the canary password, the user and the host; only the allowlisted step may surface.
        file_put_contents($this->project . '/bin/backup.sh', <<<'SH'
            echo "mariadb-dump: Access denied for user '$DB_USER'@'$DB_HOST' (using password: $DB_PASSWORD)" >&2
            echo "backup: mariadb dump failed (authentication refused)" >&2
            exit 1
            SH);

        try {
            $this->backup()->create('mariadb', 'target_database');
            self::fail('A failing backup must not be accepted.');
        } catch (DemoBackupFailed $failure) {
            self::assertSame('the mariadb dump failed: authentication refused (exit code 1)', $failure->cause);
            self::assertStringNotContainsString('test-only', $failure->cause . $failure->getMessage());
            self::assertStringNotContainsString('target.example.invalid', $failure->cause);
        }
    }

    #[DataProvider('knownCauses')]
    public function testKnownBackupMessagesMapToFixedPhrases(string $line, string $phrase): void
    {
        $cause = DemoBackupFailed::fromOutput("noise with test-only-private-demo-canary\nbackup: " . $line . "\n", 1)->cause;
        self::assertSame($phrase . ' (exit code 1)', $cause);
    }

    /** @return iterable<string, array{string, string}> */
    public static function knownCauses(): iterable
    {
        yield 'sqlite busy' => ['sqlite dump failed (database busy or locked)', 'the sqlite dump failed: database busy or locked'];

        yield 'link in the storage' => ['the mail storage holds a link or a special file: 2026/11; move it out of the storage, no archive is written', 'the media or the mail storage holds a link or a special file, or was moved; run bin/backup.sh to see which'];

        yield 'unreadable folder' => ['cannot read the media folder private', 'media or mail storage is not readable'];

        yield 'plain dump failure' => ['postgres dump failed', 'the postgres dump failed'];

        yield 'verification' => ['the sqlite dump is empty or not parseable', 'the database dump is empty or not parseable (verification failed)'];

        yield 'changed file' => ['the archive content differs from the manifest (file set, size or SHA-256)', 'a file changed while the archive was written; run again'];

        yield 'media lock' => ['media-write lock unavailable', 'the media-write lock was unavailable or expired'];

        yield 'directory' => ['the backup directory /secret/host/path is accessible to group or others (drwxr-xr-x): chmod 700 /secret/host/path', 'the private backup directory has the wrong owner or permissions'];
    }

    public function testSuccessWithoutAPublishedPrivateArchiveIsRejected(): void
    {
        file_put_contents($this->project . '/bin/backup.sh', 'exit 0');
        $this->expectException(DemoBackupFailed::class);
        $this->expectExceptionMessageIs('Backup result unavailable.');
        $this->backup()->create('mariadb', 'target_database');
    }

    private function backup(): RuntimeDemoBackup
    {
        $connection = self::createStub(Connection::class);
        $connection->method('getParams')->willReturn(['driver' => 'pdo_mysql', 'host' => 'target.example.invalid', 'user' => 'test-only-user', 'password' => 'test-only-private-demo-canary']);

        $lock = new MediaWriteLock($this->project . '/backend/var/media', $this->project . '/resolved-locks');

        return new RuntimeDemoBackup($connection, $this->project, $lock);
    }
}
