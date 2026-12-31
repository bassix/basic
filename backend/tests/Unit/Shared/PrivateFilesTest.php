<?php

declare(strict_types=1);

namespace App\Tests\Unit\Shared;

use App\Core\Contact\Infrastructure\Retention\FilesystemContactDeletionLedger;
use App\Core\Identity\Infrastructure\Retention\FilesystemAccountErasureLedger;
use App\Core\Newsletter\Infrastructure\Retention\FilesystemNewsletterErasureLedger;
use App\Core\Shared\Application\Records\RecordFiles;
use App\Core\Shared\Application\Records\RecordsRefused;
use App\Core\Shared\Application\StoragePath;
use App\Core\Shared\Infrastructure\Records\PrivateFiles;
use App\Core\Shared\Infrastructure\Records\SnapshotLease;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Symfony\Component\Filesystem\Filesystem;

/** Every file operation of the record commands (#2600): a linked, a second and a special name never lead to a foreign file. */
#[Group('critical')]
final class PrivateFilesTest extends TestCase
{
    private const string FOREIGN = 'content of a foreign file';

    private string $root;

    private string $foreign;

    protected function setUp(): void
    {
        $this->root = realpath(sys_get_temp_dir()) . '/private-files-' . bin2hex(random_bytes(6));
        $this->foreign = $this->root . '/elsewhere/foreign';
        mkdir($this->root . '/elsewhere', 0755, true);
        mkdir($this->root . '/store', 0700);
        file_put_contents($this->foreign, self::FOREIGN);
        chmod($this->foreign, 0644);
    }

    protected function tearDown(): void
    {
        self::assertSame([self::FOREIGN, 0644], [file_get_contents($this->foreign), fileperms($this->foreign) & 0777], 'the foreign file keeps content and mode');
        self::assertSame(['.', '..', 'foreign'], scandir($this->root . '/elsewhere'), 'and nothing appears beside it');
        new Filesystem()->remove($this->root);
    }

    public function testAFolderAndTheOneAboveItAreNoLinks(): void
    {
        symlink($this->root . '/elsewhere', $this->root . '/store/linked');
        symlink($this->root . '/nowhere', $this->root . '/store/dangling');

        foreach (['/store/linked', '/store/linked/below', '/store/linked/below/deeper', '/store/dangling'] as $folder) {
            foreach ([false, true] as $create) {
                $this->refused('A link lies where a private folder belongs: ' . $this->root . $folder, fn () => PrivateFiles::directory($this->root . $folder, $create));
            }
        }
        $this->refused('The private storage is unavailable', fn () => PrivateFiles::directory($this->foreign));
        PrivateFiles::directory($this->root . '/store/new');
        self::assertNull(StoragePath::kind($this->root . '/store/new'), 'a look creates nothing');
        PrivateFiles::directory($this->root . '/store/new', create: true);
        PrivateFiles::inspectFolder($this->root . '/store/new', closed: true);
        $this->refused('open to others: ' . $this->root . '/elsewhere', fn () => PrivateFiles::inspectFolder($this->root . '/elsewhere', closed: true));
    }

    public function testOnlyARegularFileIsOpenedForReading(): void
    {
        symlink($this->foreign, $this->root . '/store/link');
        self::assertTrue(posix_mkfifo($this->root . '/store/pipe', 0600));

        symlink($this->root . '/elsewhere', $this->root . '/store/alias');
        $this->refused('cannot be opened, or it is no regular file', fn () => PrivateFiles::open($this->root . '/store/alias/foreign'));
        self::assertFalse(PrivateFiles::create($this->root . '/store/alias/new'));

        // A pipe would let the command wait for ever.
        foreach (['link', 'pipe', '', 'nothing'] as $name) {
            $this->refused('cannot be opened, or it is no regular file', fn () => PrivateFiles::open(rtrim($this->root . '/store/' . $name, '/')));
        }
        file_put_contents($this->root . '/store/file', 'bytes');
        $stream = PrivateFiles::open($this->root . '/store/file');
        self::assertSame([5, hash('sha256', 'bytes'), 'bytes'], [PrivateFiles::size($stream), PrivateFiles::hash($stream), stream_get_contents($stream)]);
    }

    public function testANewFileNeverUsesANameThatIsThere(): void
    {
        symlink($this->foreign, $this->root . '/store/link');
        symlink($this->root . '/elsewhere/new', $this->root . '/store/dangling');
        link($this->foreign, $this->root . '/store/second');

        foreach (['link', 'dangling', 'second'] as $name) {
            self::assertFalse(PrivateFiles::create($this->root . '/store/' . $name), $name);
        }
        self::assertIsResource(PrivateFiles::create($this->root . '/store/file'));
        self::assertSame(0600, fileperms($this->root . '/store/file') & 0777);
    }

    public function testAnUnfinishedFileHasAFreshNameAndNeverTakesTheNameOfAnother(): void
    {
        [$stream, $staged] = PrivateFiles::stage($this->root . '/store', '2031/03/mail.eml');
        self::assertIsResource($stream);
        self::assertMatchesRegularExpression('~/store/2031/03/mail\.eml\.carry-[0-9a-f]{16}$~D', $staged);
        self::assertSame([0700, 0700, 0600], [fileperms($this->root . '/store/2031') & 0777, fileperms(\dirname($staged)) & 0777, fileperms($staged) & 0777]);
        $final = \dirname($staged) . '/mail.eml';
        link($this->foreign, $final);
        self::assertFalse(PrivateFiles::publish($staged, $final));
        unlink($final);
        self::assertTrue(PrivateFiles::publish($staged, $final));

        symlink($this->root . '/elsewhere', $this->root . '/store/2032');
        $this->refused('A link lies where a private folder belongs', fn (): array => PrivateFiles::stage($this->root . '/store', '2032/03/mail.eml'));
        symlink($this->root . '/store', $this->root . '/linked-store');
        $this->refused('A link lies where a private folder belongs', fn (): array => PrivateFiles::stage($this->root . '/linked-store', 'mail.eml'));
    }

    public function testTheRestOfAnInterruptedImportGoesByItsNameOnly(): void
    {
        $rest = '.carry-0123456789abcdef';
        mkdir($this->root . '/store/2031/03', 0700, true);
        link($this->foreign, $this->root . '/store/2031/03/a.eml' . $rest);
        symlink($this->foreign, $this->root . '/store/2031/03/b.eml' . $rest);
        mkdir($this->root . '/other/03', 0700, true);
        file_put_contents($this->root . '/other/03/c.eml' . $rest, 'the rest of another installation');
        symlink($this->root . '/other', $this->root . '/store/2032');
        file_put_contents($this->root . '/store/2031/03/a.eml', 'finished');
        file_put_contents($this->root . '/store/2031/03/other' . $rest, 'not a name of this store');
        $found = PrivateFiles::leftovers($this->store('/store'));
        self::assertSame([$this->root . '/store/2031/03/a.eml' . $rest], $found);
        self::assertTrue(PrivateFiles::remove($found[0]));
        self::assertFalse(PrivateFiles::remove($this->root . '/store/2031/03/b.eml' . $rest), 'a link is not ours');
        self::assertSame(['.', '..', 'a.eml', 'b.eml' . $rest, 'other' . $rest], scandir($this->root . '/store/2031/03'));
        self::assertSame([], PrivateFiles::leftovers($this->store('/none')));
    }

    public function testALogGrowsOnlyInItsOwnFile(): void
    {
        $log = $this->root . '/store/log.jsonl';
        PrivateFiles::append($log, "one\n");
        PrivateFiles::append($log, "two\n");
        self::assertSame(["one\ntwo\n", 0600], [PrivateFiles::read($log), fileperms($log) & 0777]);

        link($this->foreign, $this->root . '/store/second.jsonl');
        $this->refused('has a second name (a hard link)', fn () => PrivateFiles::append($this->root . '/store/second.jsonl', "x\n"));
        symlink($this->foreign, $this->root . '/store/link.jsonl');
        $this->refused('no regular file', fn () => PrivateFiles::append($this->root . '/store/link.jsonl', "x\n"));
    }

    public function testTheLeaseChangesNeitherContentNorModeOfAnotherFile(): void
    {
        $lease = new SnapshotLease($this->root . '/store', 0);
        $lock = $this->root . '/store/.snapshot.lock';

        foreach (['symlink' => 'no regular file', 'link' => 'has a second name (a hard link)'] as $kind => $message) {
            $kind($this->foreign, $lock);
            $this->refused($message, static fn (): mixed => $lease->within(static fn (): bool => true));
            unlink($lock);
        }
        symlink($this->root . '/elsewhere/new', $lock);
        $this->refused('no regular file', static fn (): true => $lease->within(static fn (): bool => true));
        symlink($this->root . '/elsewhere', $this->root . '/linked');
        $this->refused('A link lies where a private folder belongs', fn (): mixed => new SnapshotLease($this->root . '/linked', 0)->within(static fn (): bool => true));

        unlink($lock);
        self::assertTrue($lease->within(static fn (): bool => true));
        self::assertSame(0600, fileperms($lock) & 0777);
    }

    public function testNoErasureLogWritesThroughAnotherName(): void
    {
        $id = '0190a5d8-0000-7000-8000-000000000001';
        $at = new \DateTimeImmutable('2031-03-02');
        $folder = $this->root . '/store';
        $logs = [
            'deletions.jsonl'           => static fn (): string => new FilesystemContactDeletionLedger($folder)->beginDeletion($id, $at),
            'newsletter-erasures.jsonl' => static fn () => new FilesystemNewsletterErasureLedger($folder)->record($id, $at),
            'account-erasures.jsonl'    => static fn () => new FilesystemAccountErasureLedger($folder)->record($id, $at),
        ];

        foreach ($logs as $log => $write) {
            foreach ([$log, '.snapshot.lock'] as $name) {
                foreach (['symlink' => 'A link lies where', 'link' => 'has a second name'] as $kind => $message) {
                    $kind($this->foreign, $folder . '/' . $name);
                    $this->refused($message, $write);
                    unlink($folder . '/' . $name);
                }
            }
            $write();
            self::assertFileExists($folder . '/' . $log);
            unlink($folder . '/.snapshot.lock');
        }
    }

    /** The table of file operations in the pull request is complete only while this holds. */
    public function testNoOtherClassOfTheRecordCommandsNamesAPathItself(): void
    {
        $source = \dirname(__DIR__, 3) . '/src/Core';
        $files = [...(array) glob($source . '/Shared/{Application,Infrastructure}/Records/*.php', \GLOB_BRACE), ...(array) glob($source . '/Shared/Presentation/Console/*Record*.php'), ...(array) glob($source . '/*/Infrastructure/{Persistence/,}Carried*.php', \GLOB_BRACE)];
        self::assertGreaterThan(35, \count($files));
        $found = [];

        foreach ($files as $file) {
            if ('PrivateFiles.php' !== basename((string) $file) && 1 === preg_match('/(?<![\w>:])(?<!function )(?:fopen|file_(?:get|put)_contents|file|readfile|parse_ini_file|chmod|chown|chgrp|rename|unlink|mkdir|rmdir|copy|touch|link|symlink|tempnam|tmpfile|glob|scandir|opendir|dir|is_(?:file|dir|link|readable|writable|executable)|file(?:_exists|size|perms|owner|group|mtime|type)|hash_file|l?stat|realpath|readlink)\(|new \\\\?(?:Spl|Filesystem|RecursiveDirectory|Directory)/', (string) file_get_contents((string) $file))) {
                $found[] = basename((string) $file);
            }
        }
        self::assertSame([], $found, 'Use PrivateFiles, and add the operation with its test to it.');
    }

    private function store(string $folder): RecordFiles
    {
        return new readonly class($this->root . $folder) implements RecordFiles {
            public function __construct(private string $root)
            {
            }

            public function store(): string
            {
                return 'mail';
            }

            public function root(): string
            {
                return $this->root;
            }

            public function pattern(): string
            {
                return '~^[0-9]{4}/[0-9]{2}/[a-z]\.eml$~D';
            }

            public function folders(): string
            {
                return '~^[0-9]{4}(?:/[0-9]{2})?$~D';
            }

            public function paths(): iterable
            {
                return [];
            }
        };
    }

    /** @param \Closure(): mixed $work */
    private function refused(string $message, \Closure $work): void
    {
        try {
            $work();
        } catch (RecordsRefused $refused) {
            self::assertStringContainsString($message, $refused->getMessage());

            return;
        }
        self::fail('Expected a refusal: ' . $message);
    }
}
