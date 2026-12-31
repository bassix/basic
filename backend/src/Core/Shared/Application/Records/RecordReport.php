<?php

declare(strict_types=1);

namespace App\Core\Shared\Application\Records;

/** Counts and names of tables, never a value of a record. */
final class RecordReport
{
    /** @var array<string, array{kind: string, read: int, written: int, helper: bool}> by table */
    public array $tables = [];

    /** @var array<string, array{read: int, written: int, missing: list<string>}> by file store */
    public array $files = [];

    /** @var list<array{table: string, database: int, file: int, reason: string}> tables whose rows are not simply copied */
    public array $filtered = [];

    /** @var list<string> what the operator has to do for the people behind the records */
    public array $hints = [];

    /** @var list<array{table: string, count: int, reason: string}> tables with rows that do not travel */
    public array $left = [];

    /** @var array<string, array{count: int, items: list<string>}> by message */
    public array $notes = [];

    /** Persons who came with the file although the account log names them as erased; removed before the commit. */
    public int $forgotten = 0;

    /** @var array<string, int> erased again after the import, by log */
    public array $replayed = [];

    /** @var list<string> commands of replays that failed */
    public array $failedReplays = [];

    public ?string $path = null;

    /** @var list<RecordObstacle> what the operator accepted with `--accept`: losses that the export had named */
    public array $accepted = [];

    /** Whether an import deleted the record file that it had read. */
    public bool $deleted = false;

    /** @var array{release: string, createdAt: string}|null from the readable line of the file, once the file was found to be genuine */
    public ?array $origin = null;

    /** Where the work stands, for the message of an unexpected error: a table and the number of the row, never its content. */
    public string $place = 'the preparation';

    public function start(RecordTable $table): void
    {
        $this->tables[$table->name] ??= ['kind' => $table->kind, 'read' => 0, 'written' => 0, 'helper' => $table->helper];
    }

    public function row(RecordTable $table, bool $written = false): void
    {
        $this->start($table);
        $counts = $this->tables[$table->name];
        ++$counts[$written ? 'written' : 'read'];
        $this->tables[$table->name] = $counts;
    }

    /** @param bool $written the file is complete in the new storage */
    public function file(string $store, bool $written = false): void
    {
        $files = $this->files[$store] ?? ['read' => 0, 'written' => 0, 'missing' => []];
        ++$files[$written ? 'written' : 'read'];
        $this->files[$store] = $files;
    }

    /** @param string $path a file that a row names and the old storage did not have */
    public function missing(string $store, string $path): void
    {
        $files = $this->files[$store] ?? ['read' => 0, 'written' => 0, 'missing' => []];
        $files['missing'][] = $path;
        $this->files[$store] = $files;
    }

    /** @return list<string> store and path of every missing file */
    public function missingFiles(): array
    {
        $missing = [];

        foreach ($this->files as $store => $files) {
            foreach ($files['missing'] as $path) {
                $missing[] = $store . '/' . $path;
            }
        }

        return $missing;
    }

    /** @return array<string, int> */
    public function counts(): array
    {
        return array_map(static fn (array $row): int => $row['read'], $this->tables);
    }
}
