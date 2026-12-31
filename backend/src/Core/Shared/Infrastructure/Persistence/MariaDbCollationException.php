<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure\Persistence;

use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Types\StringType;
use Doctrine\DBAL\Types\Type;

/** Proves the two deliberate binary-collation exceptions without trusting the target-only CHANGE SQL. */
final class MariaDbCollationException
{
    /** @param array<string, mixed> $actual Live information_schema.COLUMNS row. */
    public static function matches(Column $expected, array $actual): bool
    {
        // These exceptions cover only plain, required VARCHARs with no default or generated value.
        // A mapping change outside that contract must be reviewed rather than silently normalized.
        if (!Type::getTypeRegistry()->get($expected->getTypeName()) instanceof StringType
            || $expected->getFixed()
            || !$expected->getNotnull()
            || null !== $expected->getDefault()
            || $expected->getAutoincrement()
            || null !== $expected->getColumnDefinition()
        ) {
            return false;
        }

        return 'varchar' === ($actual['DATA_TYPE'] ?? null)
            && 'varchar(' . $expected->getLength() . ')' === ($actual['COLUMN_TYPE'] ?? null)
            && (string) $expected->getLength() === (string) ($actual['CHARACTER_MAXIMUM_LENGTH'] ?? '')
            && 'NO' === ($actual['IS_NULLABLE'] ?? null)
            && \array_key_exists('COLUMN_DEFAULT', $actual)
            && null === $actual['COLUMN_DEFAULT']
            && 'utf8mb4' === ($actual['CHARACTER_SET_NAME'] ?? null)
            && 'utf8mb4_bin' === ($actual['COLLATION_NAME'] ?? null)
            && '' === ($actual['EXTRA'] ?? null)
            && $expected->getComment() === ($actual['COLUMN_COMMENT'] ?? null);
    }
}
