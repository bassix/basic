<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

/** Conservative public phone identity, matching the browser's canonicalPhone; ambiguous numbers stay separate. */
final class ContactNumber
{
    public static function canonical(string $value, string $country): ?string
    {
        // ECMAScript whitespace: Unicode separators, ASCII whitespace and the byte-order mark.
        $text = trim(preg_replace('/[\p{Z}\x{0009}-\x{000D}\x{FEFF}]+/u', ' ', $value) ?? $value);

        if (1 !== preg_match('/^\+?[\d\s().\/-]+$/D', $text)) {
            return null;
        }
        $prefix = [
            'DE' => '49', 'AT' => '43', 'CH' => '41', 'FR' => '33', 'ES' => '34', 'NL' => '31', 'IT' => '39',
            'PL' => '48', 'GB' => '44', 'BE' => '32', 'LU' => '352', 'US' => '1', 'CA' => '1',
        ][strtoupper($country)] ?? null;
        $trunk = \in_array(strtoupper($country), ['DE', 'AT', 'CH', 'FR', 'NL', 'GB', 'BE', 'LU'], true);
        $international = str_starts_with($text, '+') || str_starts_with($text, '00');

        if ($international && $trunk && null !== $prefix) {
            $text = preg_replace('/^(\+|00)' . $prefix . '[\s.\/-]*\(0\)/', '${1}' . $prefix, $text) ?? $text;
        }
        $digits = preg_replace('/\D/', '', $text) ?? '';

        if (str_starts_with($text, '00')) {
            $digits = substr($digits, 2);
        }

        if (!$international) {
            if (null === $prefix) {
                return null;
            }
            $digits = $prefix . ($trunk && str_starts_with($digits, '0') ? substr($digits, 1) : $digits);
        }

        return 1 === preg_match('/^[1-9]\d{6,14}$/D', $digits) ? '+' . $digits : null;
    }
}
