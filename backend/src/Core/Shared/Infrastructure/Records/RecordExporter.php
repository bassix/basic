<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure\Records;

use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\FieldSealer;
use App\Core\Shared\Application\Records\ExportRecords;
use App\Core\Shared\Application\Records\RecordFiles;
use App\Core\Shared\Application\Records\RecordMark;
use App\Core\Shared\Application\Records\RecordObstacle;
use App\Core\Shared\Application\Records\RecordReport;
use App\Core\Shared\Application\Records\RecordsRefused;
use App\Core\Shared\Application\StoragePath;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\ParameterType;
use Doctrine\DBAL\Platforms\SQLitePlatform;
use Doctrine\DBAL\TransactionIsolationLevel;
use Psr\Log\LoggerInterface;
use Symfony\Component\DependencyInjection\Attribute\AsAlias;
use Symfony\Component\DependencyInjection\Attribute\Autowire;

/** Reads the records of a live site in one consistent view into one encrypted file. It changes nothing in the database. */
#[AsAlias(ExportRecords::class)]
final readonly class RecordExporter implements ExportRecords
{
    public const string PROJECT_TABLES = 'project-tables';
    public const string PROJECT_COLUMNS = 'project-columns';
    public const string QUEUE = 'queue';
    public const string MISSING_FILES = 'missing-files';
    private const string UNFINISHED = '.part';

    public function __construct(
        private CarriedTables $carried,
        private RecordRows $rows,
        private LeftBehind $left,
        private DatabaseColumns $columns,
        private StoragePreflight $storage,
        private SnapshotLease $lease,
        private Connection $db,
        private FieldSealer $sealer,
        private Clock $clock,
        private LoggerInterface $securityLogger,
        #[Autowire('%kernel.project_dir%/var/data/carry-over')]
        private string $directory,
        #[Autowire('%env(APP_VERSION)%')]
        private string $release = 'unknown',
    ) {
    }

    public function obstacles(): array
    {
        $obstacles = [];

        foreach ($this->carried->guards() as $guard) {
            array_push($obstacles, ...$guard->obstacles());
        }
        $erasing = $this->messages("queue_name <> 'failed' AND body LIKE ?", '%EraseModuleBatch%');
        $waiting = $this->messages("queue_name <> 'failed' AND body NOT LIKE ?", '%EraseModuleBatch%');

        if ($erasing > 0) {
            $obstacles[] = new RecordObstacle('module-erasure', 'The data of a module is still being deleted. Let the worker finish.');
        }

        if ($waiting > 0) {
            $obstacles[] = new RecordObstacle(self::QUEUE, \sprintf('%d jobs wait in the queue and stay behind. Let the worker finish.', $waiting), true);
        }

        foreach ([self::PROJECT_TABLES => ['Tables', $this->left->undeclared($this->carried->stored())], self::PROJECT_COLUMNS => ['Columns', $this->columns->undeclared()]] as $code => [$what, $undeclared]) {
            if ([] !== $undeclared) {
                $obstacles[] = new RecordObstacle($code, $what . ' of the project are not declared and stay behind, see docs/records-carry-over.md.', true, array_map(static fn (string $name, int $count): string => $name . ' (' . $count . ')', array_keys($undeclared), $undeclared));
            }
        }
        $missing = $this->missingFiles();

        if ([] !== $missing) {
            $obstacles[] = new RecordObstacle(self::MISSING_FILES, \sprintf('%d private files are not in the storage. Check that it is mounted and complete.', \count($missing)), true, $missing);
        }

        return $obstacles;
    }

    public function export(bool $dryRun, array $accepted = []): RecordReport
    {
        $report = new RecordReport();

        try {
            $report->place = 'the storage';
            $this->storage->check();
        } catch (\Throwable $error) {
            throw RecordFailure::of($error, $report, 'records_export', 'export', $this->securityLogger);
        }

        return $this->lease->within(function () use ($dryRun, $accepted, $report): RecordReport {
            // One view for all tables, while the site may still answer. SQLite has it by itself.
            $isolation = $this->db->getDatabasePlatform() instanceof SQLitePlatform ? null : $this->db->getTransactionIsolation();

            try {
                $report->place = 'the beginning of the transaction';

                if ($isolation instanceof TransactionIsolationLevel) {
                    $this->db->setTransactionIsolation(TransactionIsolationLevel::REPEATABLE_READ);
                }
                $this->db->beginTransaction();
                $this->read($report, $dryRun, $accepted);

                return $report;
            } catch (\Throwable $error) {
                throw RecordFailure::of($error, $report, 'records_export', 'export', $this->securityLogger);
            } finally {
                $this->end($isolation);
            }
        });
    }

    /** Nothing was written to the database, so a connection that ends here takes nothing back: neither the result nor the first error. */
    private function end(?TransactionIsolationLevel $isolation): void
    {
        try {
            if ($this->db->isTransactionActive()) {
                $this->db->rollBack();
            }

            if ($isolation instanceof TransactionIsolationLevel) {
                $this->db->setTransactionIsolation($isolation);
            }
        } catch (\Throwable) {
            $this->securityLogger->warning('The reading transaction of the export did not end by itself.', ['event' => 'records_export']);
        }
    }

    /** @param list<string> $accepted */
    private function read(RecordReport $report, bool $dryRun, array $accepted): void
    {
        // Once more: until the lock was free, a worker could still write.
        $report->place = 'the storage';
        $this->storage->check();
        $report->place = 'the comparison of the columns';
        $this->columns->assertDeclared();
        $report->place = 'the look at what stays behind';
        $report->left = [...$this->carried->losses(), ...$this->columns->left(), ...$this->left->named()];
        $report->hints = $this->carried->hints();
        $failed = $this->messages("queue_name = 'failed' AND body LIKE ?", '%');

        if ($failed > 0) {
            $report->left[] = ['table' => 'messenger_messages', 'count' => $failed, 'reason' => 'failed jobs; look at them with messenger:failed:show'];
        }

        if ($dryRun) {
            $this->write(null, $report);

            return;
        }
        $report->place = 'the look at the obstacles';
        $obstacles = $this->obstacles();
        $open = array_filter($obstacles, static fn (RecordObstacle $item): bool => !$item->acceptable || !\in_array($item->code, $accepted, true));

        if ([] !== $open) {
            throw new RecordsRefused(implode("\n", array_merge(...array_map(static fn (RecordObstacle $item): array => $item->lines(), array_values($open)))));
        }
        // Named again in the result: the operator may repeat a command that they wrote down before this loss was there.
        $report->accepted = $obstacles;
        $report->place = 'the record file';
        $path = $this->path();
        // Only a complete file gets its final name. An export that is killed leaves one with this ending.
        $unfinished = $path . self::UNFINISHED;
        // Outside the clean-up: a file that is already there is refused and never removed.
        $file = RecordFileWriter::create($unfinished, $this->sealer, ['release' => $this->release, 'createdAt' => $this->clock->now()->format(\DATE_ATOM)]);

        try {
            $this->write($file, $report);

            // The storage can go away between the look at it and the copy.
            if ([] !== $report->missingFiles() && !\in_array(self::MISSING_FILES, $accepted, true)) {
                throw new RecordsRefused('A private file disappeared during the export.');
            }
            $file->finish(['end' => $report->counts()]);
            $report->place = 'the check of the written file';
            $this->readBack($unfinished);

            if (!PrivateFiles::publish($unfinished, $path)) {
                throw new RecordsRefused('The record file cannot get its name: ' . $path);
            }
        } catch (\Throwable $error) {
            PrivateFiles::remove($unfinished);

            throw $error;
        }
        $report->path = $path;
        $this->securityLogger->info('Records exported.', ['event' => 'records_export', 'result' => 'success', 'counts' => $report->counts(), 'missingFiles' => \count($report->missingFiles())]);
    }

    /** Everything to the closing mark, before the operator deletes the old database because of this file. */
    private function readBack(string $path): void
    {
        $file = RecordFileReader::open($path, $this->sealer);

        while (null !== ($record = $file->next())) {
            $left = \is_int($record['size'] ?? null) ? $record['size'] : 0;

            while ($left > 0) {
                $left -= \strlen($file->bytes());
            }
        }
    }

    private function write(?RecordFileWriter $file, RecordReport $report): void
    {
        $this->put($file, ['marks' => array_map(static fn (RecordMark $mark): string => $mark->fingerprint, $this->carried->marks())]);

        foreach ($this->carried->tables() as $table) {
            $report->start($table);
            $number = 1;
            $report->place = $table->name . ', row 1';

            foreach ($this->rows->read($table) as $row) {
                $this->put($file, ['table' => $table->name, 'row' => $row]);
                $report->row($table);
                $report->place = $table->name . ', row ' . ++$number;
            }

            if (null !== $table->differs) {
                $report->filtered[] = ['table' => $table->name, 'database' => $this->rows->count($table->name), 'file' => $number - 1, 'reason' => $table->differs];
            }
        }

        foreach ($this->carried->files() as $store) {
            $report->place = 'the files of ' . $store->store();

            foreach ($store->paths() as $path) {
                if ($this->file($file, $store, $path)) {
                    $report->file($store->store());
                } else {
                    $this->put($file, ['missing' => $store->store(), 'path' => $path]);
                    $report->missing($store->store(), $path);
                }
            }
        }

        foreach ($this->carried->logs() as $log) {
            $report->place = 'the erasure log ' . $log->logName();

            if (null === StoragePath::kind($log->logPath())) {
                continue;
            }
            $bytes = PrivateFiles::read($log->logPath());

            if (!$file instanceof RecordFileWriter) {
                continue;
            }
            $file->json(['log' => $log->logName(), 'size' => \strlen($bytes)]);
            $this->chunks($file, $bytes);
        }
        $report->place = 'the end of the file';
    }

    /** @param array<string, mixed> $value */
    private function put(?RecordFileWriter $file, array $value): void
    {
        if ($file instanceof RecordFileWriter) {
            $file->json($value);
        } else {
            RecordFileWriter::encode($value);
        }
    }

    /** @return list<string> store and path of every file that a row names and the storage does not have */
    private function missingFiles(): array
    {
        $missing = [];

        foreach ($this->carried->files() as $store) {
            foreach ($store->paths() as $path) {
                if (true !== StoredFile::of($store, $path)?->exists()) {
                    $missing[] = $store->store() . '/' . $path;
                }
            }
        }

        return $missing;
    }

    private function file(?RecordFileWriter $file, RecordFiles $store, string $path): bool
    {
        $stored = StoredFile::of($store, $path);

        if (true !== $stored?->exists()) {
            return false;
        }

        if (!$file instanceof RecordFileWriter) {
            return true;
        }
        // Size, hash and bytes of the same opened file.
        $stream = PrivateFiles::open($stored->path);
        $size = PrivateFiles::size($stream);
        $file->json(['file' => $store->store(), 'path' => $path, 'size' => $size, 'sha256' => PrivateFiles::hash($stream)]);

        try {
            for ($left = $size; $left > 0; $left -= \strlen($chunk)) {
                $chunk = (string) fread($stream, min($left, RecordFileWriter::CHUNK));

                if ('' === $chunk) {
                    throw new RecordsRefused('A private file changed during the export: ' . $store->store() . '/' . $path);
                }
                $file->bytes($chunk);
            }
        } finally {
            fclose($stream);
        }

        return true;
    }

    private function chunks(RecordFileWriter $file, string $bytes): void
    {
        foreach ('' === $bytes ? [] : str_split($bytes, RecordFileWriter::CHUNK) as $chunk) {
            $file->bytes($chunk);
        }
    }

    private function path(): string
    {
        PrivateFiles::directory($this->directory, create: true);

        return $this->directory . '/records-' . $this->clock->now()->setTimezone(new \DateTimeZone('UTC'))->format('Ymd\THis\Z') . '-' . bin2hex(random_bytes(3)) . '.bxr';
    }

    private function messages(string $where, string $pattern): int
    {
        return (int) $this->db->fetchOne('SELECT COUNT(*) FROM messenger_messages WHERE ' . $where, [$pattern], [ParameterType::STRING]);
    }
}
