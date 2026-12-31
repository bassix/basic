<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure\Records;

use App\Core\Shared\Application\Records\FreshInstallation;
use App\Core\Shared\Application\Records\RecordTable;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Schema\Name\OptionallyQualifiedName;
use Symfony\Component\DependencyInjection\Attribute\AsAlias;

/**
 * Tells the rows that a fresh installation wrote by itself from the records of an operator (#2600). The base seed and every content
 * set leave a receipt in `fixture_load` for each row they wrote into a table whose rows give way at an import: the hash over the name
 * of the table and all columns of the row. A row that somebody changed has another hash, and a row that somebody added has no receipt.
 */
#[AsAlias(FreshInstallation::class)]
final readonly class SeededRows implements FreshInstallation
{
    private const string PREFIX = 'seeded:';

    public function __construct(private Connection $db, private CarriedTables $carried, private LeftBehind $left)
    {
    }

    public function write(callable $work): mixed
    {
        $tables = $this->left->unknown($this->carried->stored());

        foreach ($this->carried->tables() as $name => $table) {
            if ($table->givesWay()) {
                $tables[$name] = RecordRows::identifier($name);
            }
        }
        $receipts = $this->receipts();
        $kept = [];

        // A row that was an operator's before stays one.
        foreach ($tables as $name => $table) {
            $kept[$name] = array_diff($this->rows($name, $table), $receipts);
        }

        try {
            return $work();
        } finally {
            // Also after a failure: what the first attempt wrote is no record of an operator.
            foreach ($tables as $name => $table) {
                $rows = $this->rows($name, $table);
                $new = array_diff($rows, $kept[$name], $this->receipts());
                // A row of an operator that was changed now looks like a new one. As many as are missing stay records.
                $missing = \count(array_diff($kept[$name], $rows));

                foreach (\array_slice($new, $missing) as $receipt) {
                    $this->db->insert('fixture_load', ['id' => $receipt]);
                }
            }
        }
    }

    /** How many rows of this table neither the seed nor a content set wrote. */
    public function foreign(RecordTable $table): int
    {
        return \count(array_diff($this->rows($table->name, RecordRows::identifier($table->name)), $this->receipts()));
    }

    /**
     * The same for the tables that nobody declared, by the rule of the export.
     *
     * @return array<string, int> tables with such rows
     */
    public function undeclared(): array
    {
        $receipts = $this->receipts();
        $counts = [];

        foreach ($this->left->unknown($this->carried->stored()) as $name => $table) {
            $counts[$name] = \count(array_diff($this->rows($name, $table), $receipts));
        }

        return array_filter($counts, static fn (int $count): bool => 0 !== $count);
    }

    /**
     * A receipt holds the content of the row and its number among equal ones: in a table without a key two equal rows are still two.
     *
     * @return list<string> the receipt of every row
     */
    private function rows(string $name, OptionallyQualifiedName $table): array
    {
        $receipts = $equal = [];

        foreach ($this->db->iterateAssociative('SELECT * FROM ' . $table->toSQL($this->db->getDatabasePlatform())) as $row) {
            ksort($row);
            // PostgreSQL hands out binary data as a stream.
            $row = array_map(static fn (mixed $value): mixed => \is_resource($value) ? stream_get_contents($value) : $value, $row);
            $content = hash('sha256', $name . "\0" . serialize($row));
            $equal[$content] = ($equal[$content] ?? 0) + 1;
            $receipts[] = self::PREFIX . substr(hash('sha256', $content . $equal[$content]), 0, 57);
        }

        return $receipts;
    }

    /** @return list<string> */
    private function receipts(): array
    {
        return array_map(strval(...), $this->db->fetchFirstColumn('SELECT id FROM fixture_load WHERE id LIKE ?', [self::PREFIX . '%']));
    }
}
