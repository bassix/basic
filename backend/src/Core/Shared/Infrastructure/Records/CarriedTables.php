<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure\Records;

use App\Core\Shared\Application\Records\CarriedRecords;
use App\Core\Shared\Application\Records\ChecksRecords;
use App\Core\Shared\Application\Records\ErasureLog;
use App\Core\Shared\Application\Records\ForgetsPersons;
use App\Core\Shared\Application\Records\GuardedRecords;
use App\Core\Shared\Application\Records\JoinsRecords;
use App\Core\Shared\Application\Records\RecordFiles;
use App\Core\Shared\Application\Records\RecordHints;
use App\Core\Shared\Application\Records\RecordLosses;
use App\Core\Shared\Application\Records\RecordMark;
use App\Core\Shared\Application\Records\RecordTable;
use App\Core\Shared\Application\StoragePath;
use Symfony\Component\DependencyInjection\Attribute\AutowireIterator;

/** All declarations of the contexts, in the order in which rows are written: references first. */
final readonly class CarriedTables
{
    /** @param iterable<CarriedRecords> $declarations */
    public function __construct(#[AutowireIterator('app.carried_records')] private iterable $declarations)
    {
    }

    /** @return array<non-empty-string, RecordTable> by table name */
    public function tables(): array
    {
        $tables = [];

        foreach ($this->declarations as $declaration) {
            foreach ($declaration->tables() as $table) {
                if (isset($tables[$table->name])) {
                    throw new \LogicException('The table ' . $table->name . ' is declared twice.');
                }
                $tables[$table->name] = $table;
            }
        }

        return $tables;
    }

    /** @return list<non-empty-string> the declared tables of the database, without the helpers that live only in the file */
    public function stored(): array
    {
        return array_keys(array_filter($this->tables(), static fn (RecordTable $table): bool => !$table->helper));
    }

    /** @return list<GuardedRecords> */
    public function guards(): array
    {
        return array_values(array_filter([...$this->declarations], static fn (CarriedRecords $item): bool => $item instanceof GuardedRecords));
    }

    /** @return array<string, RecordFiles> by store */
    public function files(): array
    {
        $stores = [];

        foreach ($this->declarations as $declaration) {
            if ($declaration instanceof RecordFiles) {
                $stores[$declaration->store()] = $declaration;
            }
        }

        return $stores;
    }

    /** @return array<string, ErasureLog> by log name */
    public function logs(): array
    {
        $logs = [];

        foreach ($this->declarations as $declaration) {
            if ($declaration instanceof ErasureLog) {
                $logs[$declaration->logName()] = $declaration;
            }
        }

        return $logs;
    }

    /** @return list<string> the command for each erasure log that exists */
    public function replays(): array
    {
        return array_values(array_map(static fn (ErasureLog $log): string => $log->replayCommand(), array_filter($this->logs(), static fn (ErasureLog $log): bool => null !== StoragePath::kind($log->logPath()))));
    }

    /** @return list<array{table: string, count: int, reason: string}> */
    public function losses(): array
    {
        $losses = [];

        foreach ($this->declarations as $declaration) {
            if ($declaration instanceof RecordLosses) {
                array_push($losses, ...$declaration->losses());
            }
        }

        return $losses;
    }

    /** @return list<string> */
    public function hints(): array
    {
        $hints = [];

        foreach ($this->declarations as $declaration) {
            if ($declaration instanceof RecordHints) {
                array_push($hints, ...$declaration->hints());
            }
        }

        return $hints;
    }

    /** @return list<JoinsRecords> */
    public function joiners(): array
    {
        return array_values(array_filter([...$this->declarations], static fn (CarriedRecords $item): bool => $item instanceof JoinsRecords));
    }

    /** @return list<ForgetsPersons> */
    public function forgetters(): array
    {
        return array_values(array_filter([...$this->declarations], static fn (CarriedRecords $item): bool => $item instanceof ForgetsPersons));
    }

    /** @return array<string, list<string>> ids by the rule they break, of every context */
    public function brokenRules(): array
    {
        return array_merge([], ...array_map(static fn (ChecksRecords $item): array => $item->brokenRules(), array_values(array_filter([...$this->declarations], static fn (CarriedRecords $item): bool => $item instanceof ChecksRecords))));
    }

    /** @return array<string, RecordMark> by name */
    public function marks(): array
    {
        $marks = [];

        foreach ($this->guards() as $guard) {
            foreach ($guard->marks() as $mark) {
                $marks[$mark->name] = $mark;
            }
        }

        return $marks;
    }
}
