<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure\Records;

use App\Core\Shared\Application\FieldSealer;
use App\Core\Shared\Application\Records\ErasedPersons;
use App\Core\Shared\Application\Records\ImportRecords;
use App\Core\Shared\Application\Records\PersonErasureLog;
use App\Core\Shared\Application\Records\RecordReferences;
use App\Core\Shared\Application\Records\RecordReport;
use App\Core\Shared\Application\Records\RecordsRefused;
use App\Core\Shared\Application\Records\RecordTable;
use App\Core\Shared\Application\StoragePath;
use App\Core\Shared\Infrastructure\Persistence\TableStatistics;
use Doctrine\DBAL\Connection;
use Doctrine\ORM\EntityManagerInterface;
use Psr\Log\LoggerInterface;
use Symfony\Component\DependencyInjection\Attribute\AsAlias;

/**
 * Writes a record file into a freshly rebuilt installation, all or nothing. Rows go in as they are: no use case, no domain event, no
 * mail. A dry run does the same work and rolls it back, so its counts and refusals are the real ones.
 */
#[AsAlias(ImportRecords::class)]
final readonly class RecordImporter implements ImportRecords
{
    private const string DAMAGED = 'The record file is damaged or incomplete.';
    private const string EVENT = 'records_import';
    private const string GAVE_WAY = 'Values of the seed or the content set that gave way to the live site';
    private const string STAYS = 'Rows of the seed or the content set that the live site does not have; they stay';
    private const string FALLBACK = 'Rows of the seed that the live site does not have; they are gone';
    private const string LEFTOVERS = 'Unfinished files of an earlier import that could not be removed';

    /** How many ids a refusal names. */
    private const int NAMED = 20;

    public function __construct(
        private CarriedTables $carried,
        private RecordRows $rows,
        private SeededRows $seeded,
        private DatabaseColumns $columns,
        private StoragePreflight $storage,
        private SnapshotLease $lease,
        private Connection $db,
        private EntityManagerInterface $entities,
        private FieldSealer $sealer,
        private LoggerInterface $securityLogger,
    ) {
    }

    public function resolve(string $path): string
    {
        return PrivateFiles::resolve($path);
    }

    public function import(string $path, bool $dryRun, bool $deleteFile = false): RecordReport
    {
        $report = new RecordReport();

        try {
            $report->place = 'the storage';
            $this->storage->check($path);
            $report->place = 'the record file';
            // Opened once and kept open: whatever gets this name later is neither read nor deleted.
            $file = RecordFileReader::open($path, $this->sealer);
        } catch (\Throwable $error) {
            throw RecordFailure::of($error, $report, self::EVENT, 'import', $this->securityLogger);
        }
        $this->lease->within(fn () => $this->write($file, $dryRun, $report));

        if ($dryRun) {
            return $report;
        }
        $this->entities->clear();

        // Each replay takes the lease itself. A failure leaves complete records; the operator repeats the named command.
        foreach ($this->carried->logs() as $log) {
            if (null === StoragePath::kind($log->logPath())) {
                continue;
            }

            try {
                $report->replayed[$log->logName()] = $log->replay();
            } catch (\Throwable $error) {
                $report->failedReplays[] = $log->replayCommand();
                $this->securityLogger->error('Erasure log not replayed.', ['event' => self::EVENT, 'result' => 'replay_failed', 'place' => $log->logName(), 'error' => $error::class]);
            }
        }

        // A statistics failure cannot undo the committed import or change its replay outcome.
        try {
            TableStatistics::refresh($this->db);
        } catch (\Throwable $error) {
            $this->securityLogger->warning('Table statistics refresh failed after import.', ['event' => self::EVENT, 'error' => $error::class]);
        }
        $report->deleted = $deleteFile && [] === $report->failedReplays && $file->delete();
        $this->securityLogger->info('Records imported.', ['event' => self::EVENT, 'result' => [] === $report->failedReplays ? 'success' : 'replay_failed', 'counts' => $report->counts(), 'missingFiles' => \count($report->missingFiles()), 'forgotten' => $report->forgotten]);

        return $report;
    }

    private function write(RecordFileReader $file, bool $dryRun, RecordReport $report): void
    {
        $created = [];
        $asked = false;
        $references = new RecordReferences();

        try {
            $report->place = 'the beginning of the transaction';
            $this->db->beginTransaction();
            $report->place = 'the look at the new installation';
            $this->columns->assertDeclared();
            $tables = $this->carried->tables();
            $this->assertEmpty($tables);
            // Once more: until the lock was free, a worker could still write.
            $this->storage->check();

            foreach ($tables as $table) {
                $report->start($table);
            }
            $written = $this->read($file, $tables, $references, $report, $created, $dryRun);
            $report->origin = $file->origin();
            $report->place = 'the rows of the seed and the content set';
            $this->others($tables, $written, $references);
            $report->place = 'the count before the commit';
            $this->assertWritten($tables, $report);
            $report->place = 'the rows that needed the new ids';

            foreach ($this->carried->joiners() as $joiner) {
                $joiner->joinRecords($references);
            }
            $report->place = 'the erasure of persons whom the account log names';
            $this->forget($references, $report);
            $report->place = 'the rules between the records';
            $this->assertRules();
            $report->notes = $references->notes();

            if (!$dryRun) {
                $report->place = 'the counters of generated numbers';
                $this->rows->continueNumbers(array_filter($tables, static fn (RecordTable $table): bool => !$table->helper));
                $report->place = 'the commit';
                $asked = true;
                $this->db->commit();
            }
        } catch (\Throwable $error) {
            $this->takeBack();

            // The answer can be lost although the records are in. Their files stay; a repeated import accepts them.
            if ($asked) {
                throw RecordFailure::unconfirmed($error, $report, self::EVENT, $this->carried->replays(), $this->securityLogger);
            }
            $refused = RecordFailure::of($error, $report, self::EVENT, 'import', $this->securityLogger);
            $left = array_values(array_filter($created, static fn (string $path): bool => null !== StoragePath::kind($path) && !PrivateFiles::remove($path)));

            throw [] === $left ? $refused : new RecordsRefused($refused->getMessage() . "\nThese files of the import could not be removed; the next import accepts them:\n  " . implode("\n  ", $left), previous: $refused);
        }

        if ($dryRun) {
            $this->takeBack();

            return;
        }

        // Only now: the file was read to its closing mark and the records are in. From here on nothing is a refusal any more.
        $this->takeAway($file, $references);
        $report->notes = $references->notes();
    }

    /** Before the commit was asked for, a connection that is gone has taken everything back by itself. So an error here is no news. */
    private function takeBack(): void
    {
        try {
            if ($this->db->isTransactionActive()) {
                $this->db->rollBack();
            }
        } catch (\Throwable) {
            $this->securityLogger->warning('The transaction of the import did not end by itself.', ['event' => self::EVENT]);
        }
    }

    /**
     * What the installation wrote itself and the live site does not have. A deletion on the live site was on purpose, so the default of the
     * seed goes; what a content set brought stays and is named.
     *
     * @param array<string, RecordTable>         $tables
     * @param array<string, array<string, true>> $written
     */
    private function others(array $tables, array $written, RecordReferences $references): void
    {
        foreach ($tables as $name => $table) {
            foreach ($table->givesWay() ? $this->rows->others($table, $written[$name] ?? []) : [] as $row) {
                $default = [] !== $table->fallback && $table->fallback === array_intersect_key($row, $table->fallback);
                $references->note($default ? self::FALLBACK : self::STAYS, $name . ' ' . implode(' ', array_intersect_key($row, array_flip(array_merge(...$table->replaces)))));

                if ($default) {
                    $this->rows->remove($table, $row);
                }
            }
        }
    }

    /**
     * @param array<string, RecordTable> $tables
     * @param list<string>               $created
     *
     * @param-out list<string> $created
     *
     * @return array<string, array<string, true>> keys of the rows of the file, for tables where rows give way
     */
    private function read(RecordFileReader $file, array $tables, RecordReferences $references, RecordReport $report, array &$created, bool $dryRun): array
    {
        $logs = $written = [];
        $this->assertMarks($file->next()['marks'] ?? null);

        while (null !== ($record = $file->next())) {
            if ($file->closed()) {
                $report->place = 'the end of the file';
                $this->assertCounts($record['end'] ?? null, $report);
            } elseif (\is_array($record['row'] ?? null)) {
                $this->row($tables, \is_string($record['table'] ?? null) ? $record['table'] : '', $record['row'], $references, $report, $written);
            } elseif (\is_string($record['file'] ?? null)) {
                $this->file($file, $record, $report, $created, $dryRun);
            } elseif (\is_string($record['missing'] ?? null) && \is_string($record['path'] ?? null)) {
                $report->missing($record['missing'], $record['path']);
            } elseif (\is_string($record['log'] ?? null)) {
                $logs[$record['log']] = $this->content($file, $record['size'] ?? null);
            } else {
                throw new RecordsRefused(self::DAMAGED);
            }
        }
        $report->place = 'the erasure logs';
        $this->logs($logs, $dryRun);

        return $written;
    }

    /**
     * @param array<string, RecordTable>         $tables
     * @param array<mixed>                       $row
     * @param array<string, array<string, true>> $written keys of the rows that the file already brought, for tables where rows give way
     *
     * @param-out array<string, array<string, true>> $written
     */
    private function row(array $tables, string $name, array $row, RecordReferences $references, RecordReport $report, array &$written): void
    {
        $table = $tables[$name] ?? throw new RecordsRefused('The record file holds a table this release does not know. Use the releases that the upgrade note names.');
        $report->row($table);
        $report->place = $table->name . ', row ' . $report->tables[$table->name]['read'];
        $rows = $table->earlier instanceof \Closure ? ($table->earlier)($row) : null;

        foreach ($rows ?? [[$name, $row]] as [$into, $own]) {
            $this->bring($tables[$into], $own, $references, $report, $written);
        }
    }

    /**
     * @param array<mixed>                       $row     of this release
     * @param array<string, array<string, true>> $written as for `row`
     *
     * @param-out array<string, array<string, true>> $written
     */
    private function bring(RecordTable $table, array $row, RecordReferences $references, RecordReport $report, array &$written): void
    {
        /* @var array<string, bool|int|string|null> $row */
        $row = $table->complete($row);
        $adapted = $table->adapt instanceof \Closure ? ($table->adapt)($row, $references) : $row;

        if (null === $adapted) {
            return;
        }

        $holder = null === $table->single ? null : $this->rows->holder($table, $table->single, $adapted);

        if (null !== $holder) {
            throw new RecordsRefused(\sprintf('Two rows of %s have the same %s for the database of this installation, apart from case or accents: %s and %s. Change or remove one of them on the old site and export again.', $table->name, $table->single, $holder, $this->rows->key($table, $adapted)));
        }

        foreach ($this->rows->insert($table, $adapted) as $key => $gone) {
            $key = (string) $key;

            if (isset($written[$table->name][$key])) {
                throw new RecordsRefused(\sprintf('Two rows of %s are the same for the database of this installation, apart from case or accents: %s and %s. Change one of them on the old site and export again.', $table->name, $key, $this->rows->key($table, $adapted)));
            }
            $this->gaveWay($table, $key, $gone, $adapted, $references);
        }

        if ($table->givesWay()) {
            $written[$table->name][$this->rows->key($table, $adapted)] = true;
        }
        $report->row($table, written: true);
    }

    /**
     * The names of the columns, never a value: it can be an address. Times and the edit counter say nothing about the content.
     *
     * @param array<string, bool|int|string|null> $gone
     * @param array<string, bool|int|string|null> $row
     */
    private function gaveWay(RecordTable $table, string $key, array $gone, array $row, RecordReferences $references): void
    {
        $lost = array_filter(array_keys($gone), static fn (string $column): bool => null !== $gone[$column] && $gone[$column] !== ($row[$column] ?? null) && RecordTable::TIME !== $table->columns[$column] && 'version' !== $column);

        if ([] !== $lost) {
            $references->note(self::GAVE_WAY, $table->name . ' ' . $key . ': ' . implode(', ', $lost));
        }
    }

    /**
     * Never overwrites: an equal file stays (the volume can survive a rebuild), another one with the same name stops the import.
     *
     * @param array<string, mixed> $record
     * @param list<string>         $created
     *
     * @param-out list<string> $created
     */
    private function file(RecordFileReader $file, array $record, RecordReport $report, array &$created, bool $dryRun): void
    {
        $store = $this->carried->files()[$record['file']] ?? null;
        $path = $record['path'] ?? null;
        $stored = null === $store || !\is_string($path) ? null : StoredFile::of($store, $path);

        if (null === $store || !$stored instanceof StoredFile || !\is_string($path)) {
            throw new RecordsRefused('The record file holds a private file this release does not know.');
        }
        $name = $store->store() . '/' . $path;
        $report->place = 'the file ' . $name;

        if ($stored->linked) {
            throw new RecordsRefused('A link lies where a private file belongs: ' . $name);
        }
        $kind = StoragePath::kind($stored->path);

        if (null !== $kind && $this->hash($stored->path) !== ($record['sha256'] ?? null)) {
            throw new RecordsRefused('Another file with the same name is already in the storage: ' . $name . '. Nothing is overwritten. Move it away and import again.');
        }
        $stream = $staged = null;

        // A file gets its name only when it is complete. An equal file that is already there stays untouched.
        if (!$dryRun && null === $kind) {
            [$stream, $staged] = PrivateFiles::stage($store->root(), $path);
            $created[] = $staged;
        }
        $hash = hash_init('sha256');

        foreach ($this->chunks($file, $record['size'] ?? null) as $chunk) {
            hash_update($hash, $chunk);

            if (null !== $stream && \strlen($chunk) !== @fwrite($stream, $chunk)) {
                throw new RecordsRefused('A private file cannot be written: ' . $name);
            }
        }

        if (hash_final($hash) !== ($record['sha256'] ?? null)) {
            throw new RecordsRefused(self::DAMAGED);
        }

        if (null !== $stream && null !== $staged) {
            if (!fflush($stream) || !fsync($stream) || !fclose($stream) || !PrivateFiles::publish($staged, $stored->path)) {
                throw new RecordsRefused('A private file cannot be written: ' . $name);
            }
            $created[] = $stored->path;
        }
        $report->file($store->store());
        $report->file($store->store(), written: true);
    }

    /** Persons who were erased after the export came back with the older file. They go before anybody can see them. */
    private function forget(RecordReferences $references, RecordReport $report): void
    {
        $ids = $staff = [];

        foreach ($this->carried->logs() as $log) {
            if ($log instanceof PersonErasureLog && null !== StoragePath::kind($log->logPath())) {
                array_push($ids, ...$log->erasedIds());
                array_push($staff, ...$log->erasedStaffIds());
            }
        }

        if ([] === $ids) {
            return;
        }
        $persons = new ErasedPersons($ids, $references, $staff);

        foreach ($this->carried->forgetters() as $forgetter) {
            $forgetter->forgetPersons($persons);
        }
        $report->forgotten = $persons->found;
    }

    /** The unfinished files that an interrupted import left. The record file, or what took its place, can lie under such a name. */
    private function takeAway(RecordFileReader $file, RecordReferences $references): void
    {
        foreach ($this->carried->files() as $store) {
            try {
                $left = array_filter(PrivateFiles::leftovers($store), static fn (string $path): bool => !$file->is($path) && !PrivateFiles::remove($path));
            } catch (RecordsRefused) {
                $left = [$store->root()];
            }

            foreach ($left as $path) {
                $references->note(self::LEFTOVERS, $path);
            }
        }
    }

    private function hash(string $path): string
    {
        $stream = PrivateFiles::open($path);

        try {
            return PrivateFiles::hash($stream);
        } finally {
            fclose($stream);
        }
    }

    /** @return iterable<string> */
    private function chunks(RecordFileReader $file, mixed $size): iterable
    {
        if (!\is_int($size) || $size < 0) {
            throw new RecordsRefused(self::DAMAGED);
        }

        while ($size > 0) {
            $chunk = $file->bytes();
            $size -= \strlen($chunk);

            if ($size < 0 || '' === $chunk) {
                throw new RecordsRefused(self::DAMAGED);
            }

            yield $chunk;
        }
    }

    private function content(RecordFileReader $file, mixed $size): string
    {
        $content = '';

        foreach ($this->chunks($file, $size) as $chunk) {
            $content .= $chunk;
        }

        return $content;
    }

    /**
     * The rule of bin/restore.sh: one log has to be the beginning of the other, and the longer one counts. Only missing lines are
     * appended, so an interrupted import can be repeated.
     *
     * @param array<string, string> $contents
     */
    private function logs(array $contents, bool $dryRun): void
    {
        $missing = [];

        foreach ($contents as $name => $content) {
            $log = $this->carried->logs()[$name] ?? throw new RecordsRefused('The record file holds an erasure log this release does not know.');
            $path = $log->logPath();
            $present = null === StoragePath::kind($path) ? '' : PrivateFiles::read($path);

            if (!str_starts_with($content, $present) && !str_starts_with($present, $content)) {
                throw new RecordsRefused('The erasure log ' . $name . ' of this installation does not belong to the record file.');
            }
            $missing[$path] = substr($content, \strlen($present));
        }

        foreach ($dryRun ? [] : array_filter($missing, static fn (string $lines): bool => '' !== $lines) as $path => $lines) {
            PrivateFiles::append($path, $lines);
        }
    }

    /**
     * Rows that a fresh installation wrote itself give way; everything else is a record, a changed setting as well as an enquiry.
     * A table of the project that nobody declared counts too, by the rule of the export (LeftBehind). There is no account in such an
     * installation, so nobody can change a row between this look and the commit.
     *
     * @param array<string, RecordTable> $tables
     */
    private function assertEmpty(array $tables): void
    {
        $filled = [];

        foreach ($tables as $name => $table) {
            foreach ($table->requiresEmpty as $target) {
                $existing = $this->rows->count($target);

                if (0 !== $existing) {
                    $filled[] = $target . ' (' . $existing . ')';
                }
            }
            $count = match (true) {
                $table->helper     => 0,
                $table->givesWay() => $this->seeded->foreign($table),
                default            => $this->rows->count($name),
            };

            if (0 !== $count) {
                $filled[] = $name . ' (' . $count . ')';
            }
        }

        foreach ($this->seeded->undeclared() as $name => $count) {
            $filled[] = $name . ' (' . $count . ')';
        }

        if ([] !== $filled) {
            throw new RecordsRefused('This installation already holds records: ' . implode(', ', $filled) . '. Nothing was changed. Import only into a freshly rebuilt installation without accounts.');
        }
    }

    /** @param array<string, RecordTable> $tables */
    private function assertWritten(array $tables, RecordReport $report): void
    {
        foreach ($tables as $table) {
            if (!$table->helper && [] === $table->replaces && $this->rows->count($table->name) !== $report->tables[$table->name]['written']) {
                throw new RecordsRefused('The number of rows in ' . $table->name . ' differs from the record file.');
            }
        }
    }

    /** The finished rows, whoever wrote them: the file, the mapping of an older one, or the erasure of a person. */
    private function assertRules(): void
    {
        $lines = [];

        foreach ($this->carried->brokenRules() as $rule => $ids) {
            $more = \count($ids) - self::NAMED;
            $lines[] = '  ' . $rule . ': ' . implode(', ', \array_slice($ids, 0, self::NAMED)) . ($more > 0 ? ', and ' . $more . ' more' : '');
        }

        if ([] !== $lines) {
            throw new RecordsRefused("The records do not fit together. Nothing was changed.\n" . implode("\n", $lines) . "\nCorrect these records on the old site and export again.");
        }
    }

    private function assertCounts(mixed $expected, RecordReport $report): void
    {
        $filled = static fn (mixed $count): bool => 0 !== $count;
        $counts = array_filter($report->counts(), $filled);
        $expected = array_filter(\is_array($expected) ? $expected : [], $filled);
        ksort($counts);
        ksort($expected);

        if ($counts !== $expected) {
            throw new RecordsRefused(self::DAMAGED);
        }
    }

    private function assertMarks(mixed $marks): void
    {
        if (!\is_array($marks)) {
            throw new RecordsRefused(self::DAMAGED);
        }

        foreach ($this->carried->marks() as $name => $mark) {
            if (($marks[$name] ?? null) !== $mark->fingerprint) {
                throw new RecordsRefused('The host key ' . $mark->label . ' differs from the old installation. Take it over from the old .env file.');
            }
        }
    }
}
