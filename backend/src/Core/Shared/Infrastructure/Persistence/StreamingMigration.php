<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure\Persistence;

use Doctrine\DBAL\ParameterType;
use Doctrine\Migrations\AbstractMigration;

/** Doctrine retains every queued query. Stream data changes only inside a real migration transaction. */
abstract class StreamingMigration extends AbstractMigration
{
    private ?bool $dryRun = null;
    private ?\Closure $releaseQueries = null;
    private int $executed = 0;

    public function prepareExecution(bool $dryRun, \Closure $releaseQueries): void
    {
        $this->dryRun = $dryRun;
        $this->releaseQueries = $releaseQueries;
        $this->executed = 0;
    }

    public function executedStatements(): int
    {
        return $this->executed;
    }

    protected function releasePage(): void
    {
        $this->releaseQueries?->__invoke();
    }

    /**
     * @param non-empty-string                          $table
     * @param iterable<array{string, list<int|string>}> $statements
     */
    protected function stream(string $table, iterable $statements): void
    {
        $this->abortIf(null === $this->dryRun || !$this->connection->isTransactionActive(), 'A migration runner with a transaction is required.');

        if (true === $this->dryRun) {
            // Earlier versions in a preview may only have queued the table creation.
            // Inspect columns directly because the ORM schema filter hides statistics.
            if ([] === $this->connection->createSchemaManager()->introspectTableColumnsByUnquotedName($table)) {
                $this->write("Dry run: cannot preview changes to {$table} until the table exists.");

                return;
            }

            $planned = 0;

            foreach ($statements as $_) {
                ++$planned;
            }
            $this->write("Dry run: {$planned} planned statements for {$table}.");

            return;
        }

        foreach ($statements as [$sql, $parameters]) {
            $types = array_map(static fn (int|string $value): ParameterType => \is_int($value) ? ParameterType::INTEGER : ParameterType::STRING, $parameters);
            $this->connection->executeStatement($sql, $parameters, $types);
            ++$this->executed;
        }
    }
}
