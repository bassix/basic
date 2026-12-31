<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

final class TelephoneDigits
{
    public const array SEPARATORS = ['(0)', ' ', '+', '-', '/', '(', ')', '.'];

    /**
     * Try each possible calling code length. Only compare complete national numbers,
     * with or without a trunk zero, so a shorter suffix cannot match by chance.
     *
     * @return list<string>
     */
    public static function national(string $input): array
    {
        $number = str_replace(array_diff(self::SEPARATORS, ['+']), '', $input);

        if (1 !== preg_match('/^(?:\+|00)([1-9][0-9]{7,})$/D', $number, $parts)) {
            return [];
        }

        $variants = [];

        for ($length = 1; $length <= 3; ++$length) {
            $national = substr($parts[1], $length);

            if (\strlen($national) >= 7) {
                $variants[] = $national;
                $variants[] = '0' . $national;
            }
        }

        return $variants;
    }

    public static function needle(string $input): ?string
    {
        $digits = str_replace(self::SEPARATORS, '', $input);

        if (\strlen($digits) < 5 || !ctype_digit($digits)) {
            return null;
        }

        return str_starts_with($digits, '00') ? substr($digits, 2) : (str_starts_with($digits, '0') ? substr($digits, 1) : $digits);
    }
}
