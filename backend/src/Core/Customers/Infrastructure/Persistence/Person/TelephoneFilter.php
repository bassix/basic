<?php

declare(strict_types=1);

namespace App\Core\Customers\Infrastructure\Persistence\Person;

use App\Core\Shared\Application\TelephoneDigits;

final class TelephoneFilter
{
    /**
     * @param literal-string $column
     * @param literal-string $raw
     *
     * @return array{literal-string, list<string>}
     */
    public static function match(string $column, string $raw, string $digits, string $input): array
    {
        $sql = "$column LIKE ?";
        $national = TelephoneDigits::national($input);

        if ([] !== $national) {
            $slots = implode(', ', array_fill(0, \count($national), '?'));
            $sql .= " OR ($raw NOT LIKE '+%' AND $raw NOT LIKE '00%' AND $column IN ($slots))";
        }

        return [$sql, ['%' . $digits . '%', ...$national]];
    }

    /** @return literal-string */
    public static function digits(): string
    {
        $sql = 'sc.value';

        foreach (TelephoneDigits::SEPARATORS as $separator) {
            $sql = "REPLACE($sql, '$separator', '')";
        }

        return $sql;
    }
}
