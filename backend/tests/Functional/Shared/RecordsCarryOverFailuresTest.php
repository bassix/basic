<?php

declare(strict_types=1);

namespace App\Tests\Functional\Shared;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Contact\Infrastructure\Retention\FilesystemContactDeletionLedger;
use App\Core\Identity\Infrastructure\Retention\FilesystemAccountErasureLedger;
use App\Core\Newsletter\Infrastructure\Retention\FilesystemNewsletterErasureLedger;
use App\Tests\Support\CarryOver;
use App\Tests\Support\FailingConnection;
use App\Tests\Support\StaffAccounts;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Console\Application;
use Symfony\Component\Console\Tester\CommandTester;
use Symfony\Component\DependencyInjection\ContainerInterface;
use Symfony\Component\Filesystem\Filesystem;
use Symfony\Component\Uid\Uuid;

/**
 * What is changed when it stops here (#2600): every step of the export and the import with every way of failing. No case deletes a file of a
 * row that is in the database, no case says something that it cannot know, and after each of them a repetition ends well.
 */
#[Group('critical')]
final class RecordsCarryOverFailuresTest extends ApiTestCase
{
    use CarryOver {
        setUp as private setUpCarryOver;
    }
    use StaffAccounts;

    private const array KINDS = [FailingConnection::FAILS, FailingConnection::ENDED, FailingConnection::GONE, FailingConnection::UNANSWERED];

    /** Steps of the import: words of the statement, which of the statements with these words, and the place that the message names. */
    private const array IMPORT = [
        ['BEGIN', 1, 'the beginning of the transaction'],
        ['SELECT COUNT(*) FROM contact_reply', 1, 'the look at the new installation'],
        ['INSERT INTO contact_request', 1, 'contact_request, row 1'],
        ['INSERT INTO mail_intent', 1, 'mail_intent, row 1'],
        ['FROM newsletter_list WHERE', 1, 'newsletter_list, row 1'],
        ['FROM settings', 2, 'the rows of the seed and the content set'],
        ['SELECT COUNT(*) FROM contact_reply', 2, 'the count before the commit'],
        ['DELETE FROM customer WHERE', 1, 'the erasure of persons whom the account log names'],
        ['COMMIT', 1, null],
    ];

    /** Steps of the export; the second number is that of the dry run, which looks at the obstacles last. */
    private const array EXPORT = [
        ['BEGIN', 1, 1, 'the beginning of the transaction'],
        ['SELECT COUNT(*) FROM messenger_messages', 1, 1, 'the look at what stays behind'],
        ['SELECT COUNT(*) FROM messenger_messages', 2, null, 'the look at the obstacles'],
        ['FROM contact_request ORDER BY', 1, 1, 'contact_request, row 1'],
        ['FROM mail_intent WHERE snapshot_path', 2, 1, 'the files of mail'],
    ];

    #[\Override]
    protected static ?bool $alwaysBootKernel = false;

    private FailingConnection $connection;

    /** @var array<string, string> path of each private file by the statement that finds its row */
    private array $files = [];

    protected function setUp(): void
    {
        self::bootKernel();
        $container = self::getContainer();
        $this->connection = FailingConnection::of($container->get('doctrine.dbal.default_connection'));
        self::ensureKernelShutdown();
        $this->setUpCarryOver();
    }

    public function testWhatStaysWhenAnImportStops(): void
    {
        $path = $this->oldSite();
        $wrong = [];

        foreach (self::IMPORT as [$statement, $number, $place]) {
            foreach (self::KINDS as $kind) {
                foreach ([true, false] as $dryRun) {
                    if ($dryRun && 'COMMIT' === $statement) {
                        continue;
                    }
                    $this->newSite();
                    $this->failOnce($statement, $kind, $number);
                    [$status, $output] = $this->command('app:records:import', ['file' => $path, '--dry-run' => $dryRun, '--delete-file' => true]);
                    $this->connection->repair();
                    $committed = 'COMMIT' === $statement;
                    $inside = $committed && FailingConnection::UNANSWERED === $kind;
                    $wrong = [...$wrong, ...$this->problems($statement . ', ' . $kind . ($dryRun ? ', dry run' : ''), [
                        'it reported success'                       => 0 === $status,
                        'the rows are wrong'                        => $inside !== $this->rowsAreIn(),
                        'a file of a row is gone'                   => $inside && !$this->filesAreThere(),
                        'files without a row stayed unsaid'         => !$committed && $this->someFileIsThere(),
                        'it claims that nothing was imported'       => $committed && str_contains($output, 'Nothing was imported.'),
                        'it does not say that nothing was imported' => !$committed && !str_contains($output, 'Nothing was imported.'),
                        'it does not say that it is open'           => $committed && !str_contains($output, 'It is not known whether the records are in.'),
                        'the place is missing: ' . $output          => null !== $place && !str_contains($output, 'The import stopped at ' . $place . ' (SQLSTATE '),
                        'the replays are missing'                   => $committed && !str_contains($output, 'php bin/console app:newsletter:replay-erasures '),
                        'the record file is gone or unsaid'         => !is_file($path) || !str_contains($output, 'The record file was not deleted: '),
                        'the security log has no entry'             => ['records_import', $committed ? 'unknown' : 'failure'] !== $this->lastEntry(),
                    ])];

                    // The repetition: it goes through, or it finds all records.
                    [$status, $output] = $this->command('app:records:import', ['file' => $path]);
                    $wrong = [...$wrong, ...$this->problems($statement . ', ' . $kind . ', repeated', [
                        'it does not go through: ' . $output => !$inside && 0 !== $status,
                        'it does not find the records'       => $inside && !str_contains($output, 'This installation already holds records'),
                        'rows or files are missing'          => !$this->rowsAreIn() || !$this->filesAreThere(),
                    ])];
                }
            }
        }
        self::assertSame([], $wrong);
    }

    public function testAFileThatTheImportCannotTakeAwayIsNamed(): void
    {
        $path = $this->oldSite();
        $this->newSite();
        $file = $this->root . '/' . array_first($this->files);
        $this->connection->failAt(static function (string $statement) use ($file): ?string {
            if (!str_contains($statement, 'DELETE FROM customer WHERE') || is_dir($file)) {
                return null;
            }
            // Something else has the name now, and the import takes away only what is a file.
            unlink($file);
            mkdir($file);

            return FailingConnection::FAILS;
        });
        [$status, $output] = $this->command('app:records:import', ['file' => $path]);
        $this->connection->repair();
        self::assertSame(1, $status);
        self::assertStringContainsString("These files of the import could not be removed; the next import accepts them:\n  " . $file . "\n", $output);
        self::assertStringContainsString('Nothing was imported.', $output);
    }

    /** The dry run asked for no commit, so the server takes everything back when the connection ends, with or without an answer. */
    public function testADryRunLeavesNothingAlsoWhenItsRollbackFails(): void
    {
        $path = $this->oldSite();

        foreach (self::KINDS as $kind) {
            $this->newSite();
            $this->failOnce('ROLLBACK', $kind);
            [$status, $output] = $this->command('app:records:import', ['file' => $path, '--dry-run' => true]);
            $this->connection->repair();
            self::assertSame(0, $status, $kind . $output);
            self::assertStringContainsString('Dry run: everything was rolled back.', $output, $kind);
            self::assertFalse($this->rowsAreIn(), $kind);
            self::assertFalse($this->someFileIsThere(), $kind);
        }
    }

    public function testAReplayThatFailsLeavesCompleteRecordsAndItsCommand(): void
    {
        $path = $this->oldSite();

        foreach (self::KINDS as $kind) {
            $this->newSite();
            // The first row that a replay changes after the commit. Its lock is no case: it tries again by itself.
            $committed = false;
            $done = false;
            $this->connection->failAt(static function (string $statement) use (&$committed, &$done, $kind): ?string {
                if ($committed && !$done && 1 === preg_match('/^(DELETE|UPDATE) (?!lock_keys|FROM lock_keys)/', $statement)) {
                    $done = true;

                    return $kind;
                }
                $committed = $committed || 'COMMIT' === $statement;

                return null;
            });
            [$status, $output] = $this->command('app:records:import', ['file' => $path, '--delete-file' => true]);
            $this->connection->repair();
            // A replay that lost its connection cannot give its lock back; it ends by itself after five minutes, and here at once.
            self::db()->executeStatement('DELETE FROM lock_keys');
            // Every command is a process of its own; here the next one needs an open entity manager again.
            self::getContainer()->get('doctrine')->resetManager();
            self::assertSame(1, $status, $kind);
            self::assertStringContainsString('The records are complete, but an erasure log could not be replayed.', $output, $kind);
            self::assertStringContainsString('The record file was not deleted: ' . $path, $output, $kind);
            self::assertStringNotContainsString('Nothing was imported.', $output, $kind);
            self::assertTrue($this->rowsAreIn(), $kind);
            self::assertTrue($this->filesAreThere(), $kind);
        }
    }

    public function testWhatStaysWhenAnExportStops(): void
    {
        $this->oldSite();
        $folder = $this->root . '/carry-over/';
        $wrong = [];

        foreach (self::EXPORT as [$statement, $number, $dryNumber, $place]) {
            foreach (self::KINDS as $kind) {
                foreach (null === $dryNumber ? [false] : [true, false] as $dryRun) {
                    new Filesystem()->remove($folder);
                    $this->failOnce($statement, $kind, $dryRun ? (int) $dryNumber : $number);
                    [$status, $output] = $this->command('app:records:export', ['--dry-run' => $dryRun]);
                    $this->connection->repair();
                    $wrong = [...$wrong, ...$this->problems($statement . ', ' . $kind . ($dryRun ? ', dry run' : ''), [
                        'it reported success'                => 0 === $status,
                        'a file is left'                     => [] !== glob($folder . '*'),
                        'it does not say that there is none' => !str_contains($output, 'No file was written.'),
                        'the place is missing: ' . $output   => !str_contains($output, 'The export stopped at ' . $place . ' (SQLSTATE '),
                        'the security log has no entry'      => ['records_export', 'failure'] !== $this->lastEntry(),
                        'the old site changed'               => !$this->rowsAreIn() || !$this->filesAreThere(),
                    ])];
                }
            }
        }
        self::assertSame([], $wrong);

        // The transaction only read. When its end fails, the file is complete all the same, and the output says so.
        foreach ([FailingConnection::FAILS, FailingConnection::GONE] as $kind) {
            new Filesystem()->remove($folder);
            $this->failOnce('ROLLBACK', $kind);
            [$status, $output] = $this->command('app:records:export', []);
            $this->connection->repair();
            self::assertSame(0, $status, $output);
            self::assertCount(1, (array) glob($folder . '*.bxr'));
        }
    }

    /** A disk without room: the process may not write a file beyond this size, and every write beyond it is cut off. */
    public function testWhatStaysWhenTheDiskIsFull(): void
    {
        if (!\function_exists('posix_setrlimit') || !\function_exists('pcntl_signal') || !\defined('SIGXFSZ')) {
            self::markTestSkipped('This PHP cannot limit the size of a file.');
        }
        $path = $this->oldSite(4_000_000);
        $before = posix_getrlimit(\POSIX_RLIMIT_FSIZE);
        self::assertIsArray($before);
        pcntl_signal(\SIGXFSZ, \SIG_IGN);
        self::assertTrue(posix_setrlimit(\POSIX_RLIMIT_FSIZE, 3_000_000, \is_int($before[1]) ? $before[1] : \POSIX_RLIMIT_INFINITY));

        try {
            [$status, $output] = $this->command('app:records:export', []);
            self::assertSame(1, $status);
            self::assertStringContainsString('There is no room for the record file, or its folder cannot be written: ' . $this->root . '/carry-over', $output);
            self::assertStringContainsString('No file was written.', $output);
            self::assertSame([$path], glob($this->root . '/carry-over/*'));

            $this->newSite();
            [$status, $output] = $this->command('app:records:import', ['file' => $path]);
            self::assertSame(1, $status);
            self::assertStringContainsString('A private file cannot be written: contact-attachments/', $output);
            self::assertStringContainsString('Nothing was imported.', $output);
            self::assertFalse($this->rowsAreIn());
            self::assertFalse($this->someFileIsThere());

            // The log keeps its whole lines.
            $log = $this->root . '/full.jsonl';
            file_put_contents($log, "a line\n");
            $this->assertRefused('There is no room for the erasure log', static function () use ($log): \App\Core\Shared\Application\Records\RecordReport {
                \App\Core\Shared\Infrastructure\Records\PrivateFiles::append($log, str_repeat('x', 3_000_100) . "\n");

                return new \App\Core\Shared\Application\Records\RecordReport();
            });
            clearstatcache();
            self::assertSame("a line\n", file_get_contents($log));
        } finally {
            posix_setrlimit(\POSIX_RLIMIT_FSIZE, \is_int($before[0]) ? $before[0] : \POSIX_RLIMIT_INFINITY, \is_int($before[1]) ? $before[1] : \POSIX_RLIMIT_INFINITY);
            pcntl_signal(\SIGXFSZ, \SIG_DFL);
        }
        [$status, $output] = $this->command('app:records:import', ['file' => $path]);
        self::assertSame(0, $status, $output);
        self::assertTrue($this->rowsAreIn());
        self::assertTrue($this->filesAreThere());
    }

    private function prepare(ContainerInterface $container): void
    {
        $container->set('doctrine.dbal.default_connection', $this->connection);
    }

    /**
     * One row for every step, two private files, and logs that make every replay erase somebody.
     *
     * @param positive-int $bytes of each private file
     */
    private function oldSite(int $bytes = 10): string
    {
        $this->empty();
        $attachment = Uuid::v7()->toRfc4122();
        $mail = Uuid::v7()->toRfc4122();
        $enquiry = (string) self::sample(self::db(), 'contact_request', ['status' => 'new', 'prior_status' => null, 'assignee_id' => null, 'extra' => '{}'])['id'];
        self::sample(self::db(), 'contact_attachment', ['id' => $attachment, 'contact_id' => $enquiry]);
        self::sample(self::db(), 'mail_intent', ['id' => $mail, 'status' => 'accepted', 'snapshot_path' => '2031/03/' . $mail . '.eml']);
        self::sample(self::db(), 'newsletter_list', ['list_key' => 'newsletter']);
        $subscriber = (string) self::sample(self::db(), 'newsletter_subscriber', ['email' => 'reader@example.org', 'status' => 'confirmed', 'restoration_status' => null])['id'];
        $person = self::customerSample('erased@example.org')['person'];
        $this->files = ["SELECT COUNT(*) FROM contact_attachment WHERE id = '" . $attachment . "'" => 'attachments/' . $attachment, "SELECT COUNT(*) FROM mail_intent WHERE id = '" . $mail . "'" => 'mail/2031/03/' . $mail . '.eml'];

        foreach ([...array_values($this->files), 'mail/2031/03/' . $mail . '.eml.json'] as $name) {
            new Filesystem()->dumpFile($this->root . '/' . $name, random_bytes($bytes));
        }
        $path = (string) $this->export()->path;
        $at = new \DateTimeImmutable('2031-03-02 10:00:00');
        $container = self::getContainer();
        $container->get(FilesystemNewsletterErasureLedger::class)->record($subscriber, $at);
        $container->get(FilesystemAccountErasureLedger::class)->record($person, $at);
        $deletions = $container->get(FilesystemContactDeletionLedger::class);
        $deletions->markCommitted($deletions->beginDeletion(Uuid::v7()->toRfc4122(), $at));

        return $path;
    }

    private function newSite(): void
    {
        $this->rebuild();
        $this->logged = [];
    }

    /** The first or a later statement that contains these words, after the transaction has begun. */
    private function failOnce(string $words, string $kind, int $number = 1): void
    {
        $begun = false;
        $this->connection->failAt(static function (string $statement) use (&$begun, &$number, $words, $kind): ?string {
            $begun = $begun || 'BEGIN' === $statement;
            $statement = str_replace(['"', '`'], '', $statement);

            return $begun && str_contains($statement, $words) && 0 === --$number ? $kind : null;
        });
    }

    private function rowsAreIn(): bool
    {
        return \count($this->files) === array_sum(array_map(static fn (string $query): int => (int) self::db()->fetchOne($query), array_keys($this->files)));
    }

    private function filesAreThere(): bool
    {
        return array_all($this->files, fn (string $name): bool => is_file($this->root . '/' . $name));
    }

    private function someFileIsThere(): bool
    {
        return array_any($this->files, fn (string $name): bool => is_file($this->root . '/' . $name));
    }

    /** @return array{mixed, mixed} event and result of the last entry that is no remark about the end of a transaction */
    private function lastEntry(): array
    {
        $entry = array_last(array_filter($this->logged, static fn (array $entry): bool => isset($entry['context']['result'])));

        return [$entry['context']['event'] ?? null, $entry['context']['result'] ?? null];
    }

    /**
     * @param array<string, bool> $problems
     *
     * @return list<string>
     */
    private function problems(string $case, array $problems): array
    {
        return array_map(static fn (string $problem): string => $case . ': ' . $problem, array_keys(array_filter($problems)));
    }

    /**
     * @param array<string, bool|string> $input
     *
     * @return array{int, string}
     */
    private function command(string $name, array $input): array
    {
        $tester = new CommandTester(new Application(self::$kernel ?? throw new \LogicException('No kernel.'))->find($name));

        return [$tester->execute($input), $tester->getDisplay()];
    }
}
