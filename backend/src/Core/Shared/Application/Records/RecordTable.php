<?php

declare(strict_types=1);

namespace App\Core\Shared\Application\Records;

use App\Core\Shared\Domain\ComposedText;

/**
 * What travels of one table (#2600): an allow list of columns. `name` and the column names are those of file format 1 and
 * stay as they are when the database renames or drops something; `source` and `adapt` then translate. A column that came after
 * the first release of the format stands in `since` with the value for rows of an older file. When one row of before becomes rows
 * of several tables, the declaration follows the database and `earlier` translates the rows of an older file.
 *
 * @phpstan-type Row array<string, bool|int|string|null>
 */
final readonly class RecordTable
{
    public const string TEXT = 'text';
    public const string INT = 'int';
    public const string BOOL = 'bool';
    public const string TIME = 'time';

    /** JSON travels as stored text. Only a table adapter may change its contents. */
    public const string JSON = 'json';

    /**
     * Bytes that are no text, for example the UUID type of Doctrine on MariaDB. In the file and for `adapt` they are Base64, with `text:` before
     * it when the database holds them as text. On SQLite a `source` adds `typeof(id) AS "id:class"`; without it nobody could tell.
     */
    public const string BINARY = 'binary';

    /**
     * Written as a type: text of which every row has its own. MariaDB compares it without case and accents, the other engines do not, so two
     * rows can become equal; they are refused by name.
     */
    public const string SINGLE = 'single';

    /** Begins the name of a helper: it lives only in the file, and a build-out may have a table of any name. */
    public const string REFERENCE = 'reference:';

    /** @var non-empty-array<string, self::*> */
    public array $columns;

    public ?string $single;

    /** @var array<string, true> Display fields only. An export preserves the original bytes until import. */
    public array $composed;

    /**
     * @param list<non-empty-string>                                                                                             $requiresEmpty translated tables that must be empty before a helper can write
     * @param string                                                                                                             $kind          heading of the table in the output, for example "Enquiries"
     * @param non-empty-string                                                                                                   $name          table
     * @param string                                                                                                             $columns       `id name:nfc email:single count:int held:bool created_at:time extra:json`
     * @param list<string>                                                                                                       $order         columns that give the rows a fixed order
     * @param list<non-empty-list<string>>                                                                                       $replaces      a row of the base seed or the content set that is equal in one of these groups gives way; without groups the target table must be empty
     * @param (\Closure(): iterable<array<string, mixed>>)|null                                                                  $source        rows of the old installation; null: every row of the table
     * @param (\Closure(array<string, bool|int|string|null>, RecordReferences): (array<string, bool|int|string|null>|null))|null $adapt         the row for the new installation; null: nothing to insert
     * @param array<string, string>                                                                                              $leaves        columns that stay behind, with the reason
     * @param string|null                                                                                                        $differs       why the file has other rows than the table; needed with `source`
     * @param array<string, bool|int|string|null>                                                                                $since         columns later than the first release of the format, with the value for rows of an older file
     * @param bool                                                                                                               $helper        only translates ids, holds no record of its own
     * @param bool                                                                                                               $merges        `replaces` is only about rows of the file that become one; the target table must be empty
     * @param (\Closure(array<mixed>): (list<array{string, array<string, bool|int|string|null>}>|null))|null                     $earlier       a row of an older file as rows of this release, each with its table, in the order they are written; null: the row is not older
     * @param array<string, string>                                                                                              $fallback      the row of the base seed for an installation without any of its own, by column; it goes when the file does not bring it
     */
    public function __construct(
        public string $kind,
        public string $name,
        string $columns,
        public array $order = ['id'],
        public array $replaces = [],
        public ?\Closure $source = null,
        public ?\Closure $adapt = null,
        public array $leaves = [],
        public ?string $differs = null,
        public array $since = [],
        public bool $helper = false,
        public bool $merges = false,
        public array $fallback = [],
        public ?\Closure $earlier = null,
        public array $requiresEmpty = [],
    ) {
        $parsed = $composed = [];
        $single = null;

        foreach (explode(' ', $columns) as $column) {
            [$key, $type] = explode(':', $column) + [1 => self::TEXT];

            if ('nfc' === $type) {
                $composed[$key] = true;
                $type = self::TEXT;
            }
            $single = self::SINGLE === $type ? $key : $single;
            $parsed[$key] = match ($type) {
                self::TEXT, self::INT, self::BOOL, self::TIME, self::JSON, self::BINARY => $type,
                self::SINGLE                                                            => self::TEXT,
                default                                                                 => throw new \LogicException('Unknown record column type ' . $type . '.'),
            };
        }
        $this->composed = $composed;
        $this->columns = $parsed;
        $this->single = $single;

        if ([] !== array_diff_key($since, $parsed)) {
            throw new \LogicException('A later column of ' . $name . ' is not in its list of columns.');
        }

        if ($helper !== str_starts_with($name, self::REFERENCE) || ($helper && !$source instanceof \Closure)) {
            throw new \LogicException('A helper has a source, and its name begins with ' . self::REFERENCE . ', so that it is no table: ' . $name . '.');
        }

        if ($source instanceof \Closure && !$helper && null === $differs) {
            throw new \LogicException('Say why the file has other rows than ' . $name . '.');
        }
    }

    /** A fresh installation fills this table itself. Only those rows give way, see FreshInstallation. */
    public function givesWay(): bool
    {
        return [] !== $this->replaces && !$this->merges;
    }

    /**
     * The row with all columns of this release in their order.
     *
     * @param array<bool|int|string|null> $row a row of the file
     *
     * @return array<string, bool|int|string|null>
     *
     * @throws RecordsRefused
     */
    public function complete(array $row): array
    {
        $unknown = [...array_keys(array_diff_key($row, $this->columns)), ...array_keys(array_diff_key($this->columns, $row, $this->since))];

        if ([] !== $unknown) {
            throw new RecordsRefused('The record file and this release differ in the columns of ' . $this->name . ': ' . implode(', ', $unknown) . '. Use the releases that the upgrade note names.');
        }
        $complete = [];

        foreach (array_keys($this->columns) as $column) {
            $value = \array_key_exists($column, $row) ? $row[$column] : $this->since[$column];
            $complete[$column] = isset($this->composed[$column]) && \is_string($value) ? ComposedText::of($value) : $value;
        }

        return $complete;
    }
}
