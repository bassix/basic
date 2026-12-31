<?php

declare(strict_types=1);

namespace App\Core\Customers\Domain\Person;

/**
 * The form of a VAT id (plan 31, R-31-134): capitals without spaces, dots and hyphens, two letters first, 4 to 20 letters
 * and digits, and the format of the prefix where the table knows it. Nobody outside is asked whether it exists.
 */
final class VatId
{
    public const int MAX = 20;

    /** What follows the prefix. */
    private const array FORMATS = [
        'U\d{8}'                   => ['AT'],
        '[01]\d{9}'                => ['BE'],
        '\d{9,10}'                 => ['BG'],
        '\d{8}[A-Z]'               => ['CY'],
        '\d{8,10}'                 => ['CZ'],
        '\d{9}'                    => ['DE', 'EE', 'EL', 'PT'],
        '\d{8}'                    => ['DK', 'FI', 'HU', 'LU', 'MT', 'SI'],
        '[A-Z\d]\d{7}[A-Z\d]'      => ['ES'],
        '[A-Z\d]{2}\d{9}'          => ['FR'],
        '\d{11}'                   => ['HR', 'IT', 'LV'],
        '\d[A-Z\d]\d{5}[A-Z]{1,2}' => ['IE'],
        '(?:\d{9}|\d{12})'         => ['LT', 'GB', 'XI'],
        '\d{9}B\d{2}'              => ['NL'],
        '\d{10}'                   => ['PL', 'SK'],
        '\d{2,10}'                 => ['RO'],
        '\d{12}'                   => ['SE'],
        'E\d{9}(?:MWST|TVA|IVA)?'  => ['CH'],
        '\d{9}(?:MVA)?'            => ['NO'],
    ];

    /** @return ?string the stored form, null for a value that is none */
    public static function normalized(string $raw): ?string
    {
        $value = strtoupper((string) preg_replace('/[ .\-]/', '', $raw));

        if (1 !== preg_match('/^[A-Z]{2}[A-Z\d]{2,18}$/D', $value)) {
            return null;
        }

        foreach (self::FORMATS as $format => $prefixes) {
            if (\in_array(substr($value, 0, 2), $prefixes, true)) {
                return 1 === preg_match('/^' . $format . '$/D', substr($value, 2)) ? $value : null;
            }
        }

        return $value;
    }
}
