<?php

declare(strict_types=1);

namespace App\Core\Shared\Application\Records;

use App\Core\Shared\Domain\ComposedText;

/** Only named members of a postal address, person or translated list name. Keep untouched JSON byte for byte. */
final class RecordNames
{
    // After validation, match whole strings (including escapes) so braces in text cannot change the path.
    private const string TOKEN = <<<'REGEX'
        ~[{}\[\]]|("(?:[^"\\]++|\\.)*+")(?:(\s*:\s*)("(?:[^"\\]++|\\.)*+"))?~
        REGEX;

    public static function compose(string $json, string ...$members): string
    {
        if (!json_validate($json)) {
            throw new RecordsRefused('Invalid JSON in a record with names.');
        }
        $path = '';

        return preg_replace_callback(self::TOKEN, static function (array $match) use (&$path, $members): string {
            $token = $match[0];

            if ('{' === $token || '[' === $token) {
                $path .= $token;
            } elseif ('}' === $token || ']' === $token) {
                $path = substr($path, 0, -1);
            } elseif (isset($match[3]) && ('{' === $path || '[{' === $path) && \in_array(json_decode($match[1], flags: \JSON_THROW_ON_ERROR), $members, true)) {
                $value = json_decode($match[3], flags: \JSON_THROW_ON_ERROR);
                \assert(\is_string($value));
                $name = ComposedText::of($value);

                if ($name !== $value) {
                    return $match[1] . $match[2] . json_encode($name, \JSON_THROW_ON_ERROR|\JSON_UNESCAPED_UNICODE|\JSON_UNESCAPED_SLASHES);
                }
            }

            return $token;
        }, $json) ?? throw new RecordsRefused('Unable to compose record names.');
    }
}
