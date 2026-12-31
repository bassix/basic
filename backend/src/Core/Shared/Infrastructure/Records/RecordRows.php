<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure\Records;

use App\Core\Shared\Application\Records\RecordsRefused;
use App\Core\Shared\Application\Records\RecordTable;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\ParameterType;
use Doctrine\DBAL\Platforms\AbstractMySQLPlatform;
use Doctrine\DBAL\Platforms\PostgreSQLPlatform;
use Doctrine\DBAL\Platforms\SQLitePlatform;
use Doctrine\DBAL\Schema\Name\OptionallyQualifiedName;

/** Rows of an allow list in one form for all three engines: text, int, bool, null, UTC time as `Y-m-d H:i:s`, JSON as its stored text. */
final class RecordRows
{
    private const string TIME = 'Y-m-d H:i:s';

    /** Columns of bytes. A text goes in there as bytes too: PostgreSQL would read a backslash in it as the beginning of a code. */
    private const array BYTES = ['binary', 'varbinary', 'tinyblob', 'blob', 'mediumblob', 'longblob', 'bytea'];

    /** Before the Base64 of bytes that the database holds as text. SQLite tells both apart, also in one column. */
    private const string AS_TEXT = 'text:';

    /** @var array<string, array<string, array{type: string, length: ?int, default: ?string, generated: bool, identity: bool}>> by table; asked once, because every value needs it */
    private array $columns = [];

    public function __construct(private readonly Connection $db)
    {
    }

    /** @return array<string, array{type: string, length: ?int, default: ?string, generated: bool, identity: bool}> from the catalogue of the database, by name; none for a table that does not exist */
    public function columns(string $table): array
    {
        if (isset($this->columns[$table])) {
            return $this->columns[$table];
        }
        $name = self::identifier($table);
        $schema = $name->getQualifier()?->getValue();
        $platform = $this->db->getDatabasePlatform();
        $rows = $platform instanceof SQLitePlatform
            ? $this->db->fetchAllAssociative('SELECT name, type AS kind, NULL AS max_chars, dflt_value AS standard, CASE WHEN hidden IN (2, 3) THEN 1 ELSE 0 END AS made, 0 AS numbered FROM pragma_table_xinfo(?)', [$name->getUnqualifiedName()->getValue()])
            : $this->db->fetchAllAssociative(\sprintf("SELECT column_name AS name, data_type AS kind, character_maximum_length AS max_chars, column_default AS standard, CASE WHEN is_generated = 'ALWAYS' THEN 1 ELSE 0 END AS made, %s AS numbered FROM information_schema.columns WHERE table_name = ? AND table_schema = %s ORDER BY ordinal_position", $platform instanceof PostgreSQLPlatform ? "CASE WHEN is_identity = 'YES' THEN 1 ELSE 0 END" : '0', null !== $schema ? '?' : ($platform instanceof PostgreSQLPlatform ? 'current_schema()' : 'DATABASE()')), null === $schema ? [$name->getUnqualifiedName()->getValue()] : [$name->getUnqualifiedName()->getValue(), $schema]);
        $columns = [];

        foreach ($rows as $row) {
            $kind = strtolower((string) $row['kind']);
            $length = $row['max_chars'];

            if ($platform instanceof SQLitePlatform && 1 === preg_match('/^varchar\((\d+)\)$/D', $kind, $match)) {
                $length = $match[1];
            }
            $columns[(string) $row['name']] = ['type' => $kind, 'length' => null === $length ? null : (int) $length, 'default' => null === $row['standard'] ? null : (string) $row['standard'], 'generated' => 1 === (int) $row['made'], 'identity' => 1 === (int) $row['numbered']];
        }

        return $this->columns[$table] = $columns;
    }

    /** A table of any name, a reserved word or capital letters too. Outside the schema of the connection the name is `schema.table`. */
    public static function identifier(string $table): OptionallyQualifiedName
    {
        $parts = explode('.', $table, 2);
        $name = array_pop($parts);
        $schema = array_pop($parts);
        \assert('' !== $name && '' !== $schema);

        return OptionallyQualifiedName::quoted($name, $schema);
    }

    /** @return iterable<array<string, bool|int|string|null>> */
    public function read(RecordTable $table): iterable
    {
        $number = 0;

        foreach ($table->source instanceof \Closure ? ($table->source)() : $this->all($table) as $row) {
            yield $this->normal($table, $row, ++$number);
        }
    }

    public function count(string $table): int
    {
        return (int) $this->db->fetchOne('SELECT COUNT(*) FROM ' . $this->table($table));
    }

    /**
     * @param array<string, bool|int|string|null> $row
     *
     * @return array<string, array<string, bool|int|string|null>> the rows that gave way, by key; not where rows of the file become one
     */
    public function insert(RecordTable $table, array $row): array
    {
        // NFC can expand a name. Check the final value before replacing any row, even in permissive SQL modes.
        $columns = $this->columns($table->name);

        foreach ($table->composed as $column => $_) {
            $limit = $columns[$column]['length'];
            $value = $row[$column] ?? null;

            if (null !== $limit && \is_string($value) && mb_strlen($value, 'UTF-8') > $limit) {
                throw new RecordsRefused($table->name . '.' . $column . ' exceeds ' . $limit . ' characters after composition.');
            }
        }
        $gone = [];

        foreach ($table->replaces as $group) {
            [$where, $types] = $this->bound($table, array_intersect_key($row, array_flip($group)));

            foreach ($table->givesWay() ? $this->db->fetchAllAssociative('SELECT ' . $this->selected($table) . ' FROM ' . $this->table($table->name) . ' WHERE ' . implode(' AND ', array_map(static fn (string $column): string => $column . ' = ?', array_keys($where))), array_values($where), array_values($types)) : [] as $present) {
                $present = $this->normal($table, $present);
                $gone[$this->key($table, $present)] = $present;
            }
            $this->db->delete($this->table($table->name), $where, $types);
        }
        [$values, $types] = $this->bound($table, $row);
        // PostgreSQL would refuse, or replace, the number of a row in an identity column.
        $numbered = array_any($columns, static fn (array $column): bool => $column['identity']);
        $this->db->executeStatement('INSERT INTO ' . $this->table($table->name) . ' (' . implode(', ', array_keys($values)) . ')' . ($numbered ? ' OVERRIDING SYSTEM VALUE' : '') . ' VALUES (' . implode(', ', array_fill(0, \count($values), '?')) . ')', array_values($values), array_values($types));

        return $gone;
    }

    /** @param array<string, bool|int|string|null> $row @return string|null key of a row that holds the same value for this database */
    public function holder(RecordTable $table, string $column, array $row): ?string
    {
        [$where, $types] = $this->bound($table, [$column => $row[$column] ?? null]);
        $list = implode(', ', array_map($this->name(...), $table->order));
        $holder = $this->db->fetchNumeric('SELECT ' . $list . ' FROM ' . $this->table($table->name) . ' WHERE ' . $this->name($column) . ' = ?', array_values($where), array_values($types));

        return false === $holder ? null : implode(' ', array_map(static fn (mixed $value): string => \is_scalar($value) ? (string) $value : '', $holder));
    }

    /**
     * What the installation wrote itself and no row of the file replaced.
     *
     * @param array<string, true> $written keys of the rows of the file
     *
     * @return iterable<string, array<string, bool|int|string|null>> by key
     */
    public function others(RecordTable $table, array $written): iterable
    {
        foreach ($this->db->fetchAllAssociative('SELECT ' . $this->selected($table) . ' FROM ' . $this->table($table->name)) as $row) {
            $row = $this->normal($table, $row);
            $key = $this->key($table, $row);

            if (!isset($written[$key])) {
                yield $key => $row;
            }
        }
    }

    /** @param array<string, bool|int|string|null> $row a row of the table, by its key */
    public function remove(RecordTable $table, array $row): void
    {
        $this->db->delete($this->table($table->name), ...$this->bound($table, array_intersect_key($row, array_flip($table->order))));
    }

    /**
     * PostgreSQL counts generated numbers beside the table, so rows with a number of their own do not move that counter. Several tables can
     * share one: the highest number of all of them counts, and a counter that is further already stays. MariaDB and SQLite do it themselves.
     *
     * @param iterable<RecordTable> $tables
     */
    public function continueNumbers(iterable $tables): void
    {
        if (!$this->db->getDatabasePlatform() instanceof PostgreSQLPlatform) {
            return;
        }
        $highest = [];

        foreach ($tables as $table) {
            foreach (array_keys($table->columns, RecordTable::INT, true) as $column) {
                $counter = $this->counter($table->name, $column);

                if (null !== $counter) {
                    $highest[$counter] = max($highest[$counter] ?? 0, (int) $this->db->fetchOne('SELECT MAX(' . $this->name($column) . ') FROM ' . $this->table($table->name)));
                }
            }
        }

        foreach ($highest as $counter => $number) {
            // The name comes from the database, with its quotes.
            $present = $this->db->fetchAssociative('SELECT last_value, CASE WHEN is_called THEN 1 ELSE 0 END AS used FROM ' . $counter);

            if (false !== $present && $number >= (int) $present['last_value'] + (int) $present['used']) {
                $this->db->executeQuery('SELECT setval(CAST(? AS regclass), CAST(? AS BIGINT))', [$counter, $number]);
            }
        }
    }

    /** @param array<string, bool|int|string|null> $row */
    public function key(RecordTable $table, array $row): string
    {
        return implode(' ', array_map(static fn (string $column): string => (string) $row[$column], $table->order));
    }

    /** Named in the default of the column, of the column itself (identity, serial), or beside it under the name that Doctrine gives. */
    private function counter(string $table, string $column): ?string
    {
        $name = self::identifier($table);
        $default = 1 === preg_match("/^nextval\\('(.+)'::regclass\\)$/D", $this->columns($table)[$column]['default'] ?? '', $match) ? str_replace("''", "'", $match[1]) : null;
        $beside = OptionallyQualifiedName::quoted($name->getUnqualifiedName()->getValue() . '_' . $column . '_seq', $name->getQualifier()?->getValue())->toSQL($this->db->getDatabasePlatform());
        $counter = $this->db->fetchOne('SELECT CAST(COALESCE(to_regclass(?), to_regclass(pg_get_serial_sequence(?, ?)), to_regclass(?)) AS TEXT)', [$default, $this->table($table), $column, $beside]);

        return \is_string($counter) ? $counter : null;
    }

    /** @return iterable<array<string, mixed>> */
    private function all(RecordTable $table): iterable
    {
        return $this->db->iterateAssociative('SELECT ' . $this->selected($table) . ' FROM ' . $this->table($table->name) . ' ORDER BY ' . implode(', ', array_map($this->name(...), $table->order)));
    }

    /** The declared columns, each in the form in which nothing of it is lost. On SQLite with the way it is stored, as `<column>:class`. */
    private function selected(RecordTable $table): string
    {
        $platform = $this->db->getDatabasePlatform();
        $known = $this->columns($table->name);
        $selected = [];

        foreach (array_keys($table->columns) as $column) {
            $name = $this->name($column);
            // MariaDB prints a FLOAT with six digits only.
            $selected[] = $platform instanceof AbstractMySQLPlatform && 'float' === ($known[$column]['type'] ?? '') ? 'CAST(' . $name . ' AS DOUBLE) AS ' . $name : $name;

            if ($platform instanceof SQLitePlatform) {
                $selected[] = 'typeof(' . $name . ') AS ' . $this->name($column . ':class');
            }
        }

        return implode(', ', $selected);
    }

    /**
     * @param array<string, mixed> $row
     * @param int                  $number of the row, for the message; 0 for a row of the new installation
     *
     * @return array<string, bool|int|string|null>
     *
     * @throws RecordsRefused when the value cannot travel as it is
     */
    private function normal(RecordTable $table, array $row, int $number = 0): array
    {
        $known = $this->columns($table->name);
        $normal = [];

        foreach ($table->columns as $column => $type) {
            if (!\array_key_exists($column, $row)) {
                throw new \LogicException('The record source of ' . $table->name . ' lacks the column ' . $column . '.');
            }
            $value = $row[$column];
            $value = \is_resource($value) ? (string) stream_get_contents($value) : $value;
            $class = $row[$column . ':class'] ?? null;
            $normal[$column] = null === $value ? null : $this->value($type, $known[$column]['type'] ?? '', $value, \is_string($class) ? $class : null) ?? throw new RecordsRefused(\sprintf('%s, row %d: the value in %s cannot travel as `%s` without a change. Correct the value, or the type in the declaration (docs/records-carry-over.md).', $table->name, $number, $column, $type));
        }

        return $normal;
    }

    /**
     * The value for the file; null when bound() could not put the same back into a column of this type.
     *
     * @param string      $kind  type of the column in the database
     * @param string|null $class how SQLite stores it; unknown for the row of a source
     */
    private function value(string $type, string $kind, mixed $value, ?string $class): bool|int|string|null
    {
        $platform = $this->db->getDatabasePlatform();
        $sqlite = $platform instanceof SQLitePlatform;
        $mariadb = $platform instanceof AbstractMySQLPlatform;
        // Here SQLite converts nothing: 12 and '12' stay two values.
        $loose = $sqlite && ('' === $kind || str_contains($kind, 'blob'));

        if (RecordTable::BINARY === $type) {
            return !\is_string($value) || ($sqlite && null === $class) ? null : (($sqlite ? 'blob' === $class : \in_array($kind, self::BYTES, true)) ? '' : self::AS_TEXT) . base64_encode($value);
        }

        if ('blob' === $class) {
            return null;
        }

        return match ($type) {
            RecordTable::INT  => \is_int($value) || \is_bool($value) ? (int) $value : (\is_string($value) && !$loose && (string) (int) $value === $value ? (int) $value : null),
            RecordTable::BOOL => \in_array($value, $loose ? [true, false, 1, 0] : [true, false, 1, 0, '1', '0'], true) ? (bool) $value : null,
            RecordTable::TIME => $this->time($value, $mariadb && \in_array($kind, ['datetime', 'timestamp'], true)),
            default           => match (true) {
                \is_string($value) => mb_check_encoding($value, 'UTF-8') && (!$mariadb || 'bit' !== $kind) ? $value : null,
                \is_int($value)    => $loose ? null : (string) $value,
                // Every digit; a cast stops after fourteen.
                \is_float($value) => $loose || !is_finite($value) ? null : var_export($value, true),
                default           => null,
            },
        };
    }

    /**
     * Without a fraction and without a time zone, because the type has room for neither.
     *
     * @param bool $padded the column itself prints zeros for a fraction, and gets them back by itself
     */
    private function time(mixed $value, bool $padded): ?string
    {
        if ($value instanceof \DateTimeInterface) {
            return '000000' === $value->format('u') ? $value->format(self::TIME) : null;
        }

        return \is_string($value) && 1 === preg_match('/^([0-9]{4}-[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}:[0-9]{2})' . ($padded ? '(?:\\.0+)?' : '') . '$/D', $value, $match) ? $match[1] : null;
    }

    /**
     * The other direction of value(), also decided by the type of the column.
     *
     * @param array<string, bool|int|string|null> $row
     *
     * @return array{array<string, bool|int|string|null>, array<string, ParameterType>} values and types by quoted column
     */
    private function bound(RecordTable $table, array $row): array
    {
        $platform = $this->db->getDatabasePlatform();
        $known = $this->columns($table->name);
        $values = $types = [];

        foreach ($row as $column => $value) {
            $kind = $known[$column]['type'] ?? '';
            $type = $table->columns[$column] ?? RecordTable::TEXT;
            $bytes = !$platform instanceof SQLitePlatform && \in_array($kind, self::BYTES, true);

            if (RecordTable::BINARY === $type && \is_string($value)) {
                $text = str_starts_with($value, self::AS_TEXT);
                $bytes = $platform instanceof SQLitePlatform ? !$text : $bytes;
                $value = (string) base64_decode($text ? substr($value, \strlen(self::AS_TEXT)) : $value, true);
            } elseif (\is_bool($value) && 'boolean' !== $kind) {
                $value = (int) $value;
            } elseif (\is_string($value) && 'bit' === $kind && $platform instanceof AbstractMySQLPlatform) {
                $value = (int) $value;
            }
            $values[$this->name($column)] = $bytes && \is_int($value) ? (string) $value : $value;
            $types[$this->name($column)] = match (true) {
                $bytes           => ParameterType::LARGE_OBJECT,
                \is_bool($value) => ParameterType::BOOLEAN,
                // MariaDB takes a bare number for the position in the list of an ENUM.
                \is_int($value) => \in_array($kind, ['enum', 'set'], true) ? ParameterType::STRING : ParameterType::INTEGER,
                default         => ParameterType::STRING,
            };
        }

        return [$values, $types];
    }

    private function table(string $name): string
    {
        return self::identifier($name)->toSQL($this->db->getDatabasePlatform());
    }

    private function name(string $identifier): string
    {
        return $this->db->quoteSingleIdentifier($identifier);
    }
}
