<?php

declare(strict_types=1);

namespace App\Tests\Integration\Shared;

use App\Core\Shared\Infrastructure\Backup\SealedArchive;
use App\Tests\Support\MediaLockFixture;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;
use Symfony\Component\Filesystem\Filesystem;
use Symfony\Component\Process\Process;

/** What bin/backup-seal.php says about a copy comes from the archive and never from the note beside it (#2626). */
final class BackupSealTest extends TestCase
{
    private const string NAME = 'acme-prod-backup-20270115T031500Z-mariadb.tar.gz';
    private const string ERASED = '{"id":"01952120-4589-7000-8000-000000000001","at":"2026-11-10T00:00:00+00:00"}' . "\n";

    private string $root;

    protected function setUp(): void
    {
        $this->root = MediaLockFixture::createDirectory();
        mkdir($this->root . '/stage/mail', 0700, true);
        file_put_contents($this->root . '/stage/manifest.json', '{"schema_version":1,"doctrine_migration":"Version1","installation_ready":true,"schema_checked":true}');
        mkdir($this->root . '/stage/db');
        copy($this->root . '/stage/manifest.json', $this->root . '/stage/db/recovery.json');
        file_put_contents($this->root . '/stage/mail/account-erasures.jsonl', self::ERASED);
    }

    protected function tearDown(): void
    {
        new Filesystem()->remove($this->root);
    }

    /** @return iterable<string, array{string}> what stands behind the checksum in the note beside the archive */
    public static function notes(): iterable
    {
        yield 'the note of the backup' => ["# bytes 1\n# damaged mail/newsletter-erasures.jsonl\n"];

        yield 'a note that was made anew' => ["# bytes 1\n"];

        yield 'a note that was cut' => ["# bytes 1\n# damag"];

        yield 'a note that names another list' => ["# bytes 1\n# damaged mail/account-erasures.jsonl\n"];

        yield 'a note that says the opposite' => ["# bytes 1\n# whole\n"];
    }

    #[DataProvider('notes')]
    public function testADamagedListIsNamedWhateverTheNoteSays(string $note): void
    {
        file_put_contents($this->root . '/stage/mail/newsletter-erasures.jsonl', self::ERASED . substr(self::ERASED, 0, 60));

        self::assertSame('damaged mail/newsletter-erasures.jsonl', $this->seal($note));
    }

    public function testWithdrawalJournalIsCheckedInsideTheSealedBytes(): void
    {
        file_put_contents($this->root . '/stage/mail/newsletter-withdrawals.jsonl', self::ERASED);

        self::assertSame('damaged mail/newsletter-withdrawals.jsonl', $this->seal("# whole\n"));
    }

    public function testWholeListsAreSaidToBeWholeAlsoAgainstTheNote(): void
    {
        self::assertSame('verified', $this->seal("# bytes 1\n# damaged mail/account-erasures.jsonl\n"));
    }

    public function testManifestLargerThanTheContainerTemporaryVolume(): void
    {
        $manifest = $this->root . '/stage/manifest.json';

        for ($i = 0; $i < 65; ++$i) {
            file_put_contents($manifest, str_repeat(' ', 1024 * 1024), \FILE_APPEND);
        }

        self::assertSame('verified', $this->seal(''));
    }

    public function testBothMigrationFieldsMustComeFromTheArchive(): void
    {
        foreach ([
            '{"schema_version":1,"doctrine_migration":"Version1"}',
            '{"schema_version":1,"doctrine_migration":"Version1","installation_ready":false}',
            '{"schema_version":1,"doctrine_migration":"Version1","installation_ready":"true"}',
            '{"schema_version":1,"doctrine_migration":"Version1","installation_ready":true}',
            '{"schema_version":1,"doctrine_migration":"Version1","installation_ready":true,"schema_checked":"true"}',
            '{}',
            '{"schema_version":0,"doctrine_migration":"Version1","installation_ready":true}',
            '{"schema_version":1,"doctrine_migration":"","installation_ready":true}',
        ] as $manifest) {
            file_put_contents($this->root . '/stage/manifest.json', $manifest);
            file_put_contents($this->root . '/stage/db/recovery.json', $manifest);
            $this->pack("# recovery\n");
            $process = $this->process(\dirname(__DIR__, 3) . '/bin');

            self::assertSame(1, $process->run());
            self::assertStringContainsString('installation snapshot', $process->getErrorOutput());
            self::assertStringNotContainsString('sealed=', $process->getErrorOutput());
        }
    }

    public function testOnlySmallVerifiedMetadataCanQualifyAnArchive(): void
    {
        $path = $this->root . '/stage/db/recovery.json';
        file_put_contents($path, str_repeat(' ', 4097), \FILE_APPEND);

        foreach (['too large', 'installation snapshot'] as $reason) {
            $this->pack('');
            $process = $this->process(\dirname(__DIR__, 3) . '/bin');
            self::assertSame(1, $process->run());
            self::assertStringContainsString($reason, $process->getErrorOutput());

            if (is_file($path)) {
                unlink($path);
            }
        }
    }

    public function testNoAnswerOfTheApplicationIsAFailure(): void
    {
        $this->pack('');
        $program = $this->root . '/backend/bin';
        $classes = $this->root . '/backend/src/Core/Shared/Infrastructure/Backup';
        new Filesystem()->mirror(\dirname(__DIR__, 3) . '/src/Core/Shared/Infrastructure/Backup', $classes);
        new Filesystem()->copy(\dirname(__DIR__, 3) . '/bin/backup-seal.php', $program . '/backup-seal.php');

        foreach (['', '<?php echo "something else\n";', '<?php echo "whole\n"; exit(1);'] as $judge) {
            file_put_contents($program . '/erasure-list-check.php', $judge);
            $process = $this->process($program);

            self::assertSame(1, $process->run(), $judge);
            self::assertSame("backup-seal: nobody could judge the list mail/account-erasures.jsonl in the archive\n", $process->getErrorOutput(), $judge);
        }
    }

    public function testTheChecksumIsTheOneOfTheArchiveAndNotOfTheNote(): void
    {
        $this->pack('');
        file_put_contents($this->root . '/' . self::NAME, 'x', \FILE_APPEND);
        $program = [\PHP_BINARY, \dirname(__DIR__, 3) . '/bin/backup-seal.php', 'checksum'];

        self::assertSame(hash_file('sha256', $this->root . '/' . self::NAME) . "\n", new Process([...$program, $this->root . '/' . self::NAME])->mustRun()->getOutput());
        $gone = new Process([...$program, $this->root . '/gone']);
        self::assertSame(1, $gone->run());
        self::assertSame('', $gone->getOutput());
    }

    /** Seals the archive and compares everything that is said about the copy with the copy itself; gives back what is said about the lists. */
    private function seal(string $note): string
    {
        $this->pack($note);
        $process = $this->process(\dirname(__DIR__, 3) . '/bin');
        $process->mustRun();
        $copy = $process->getOutput();
        $said = 'backup-seal: sealed=' . \strlen($copy) . ' ' . hash('sha256', $copy) . ' ' . hash('sha256', substr($copy, -1048576)) . ' ' . hash_file('sha256', $this->root . '/' . self::NAME) . ' ';
        self::assertStringStartsWith($said, $process->getErrorOutput());

        return rtrim(substr($process->getErrorOutput(), \strlen($said)), "\n");
    }

    private function pack(string $note): void
    {
        // More than 1 MiB that cannot be compressed: then the last MiB is not the whole copy.
        file_put_contents($this->root . '/stage/dump', random_bytes(1500000));
        new Process(['tar', '-czf', $this->root . '/' . self::NAME, '-C', $this->root . '/stage', 'manifest.json', 'db', 'dump', 'mail'])->mustRun();
        file_put_contents($this->root . '/' . self::NAME . '.sha256', hash_file('sha256', $this->root . '/' . self::NAME) . '  ' . self::NAME . "\n" . $note);
    }

    private function process(string $program): Process
    {
        $public = SealedArchive::publicKeyOf(SealedArchive::createPrivateKey());

        return new Process([\PHP_BINARY, '-d', 'memory_limit=32M', $program . '/backup-seal.php', 'seal', $public, $this->root . '/' . self::NAME]);
    }
}
