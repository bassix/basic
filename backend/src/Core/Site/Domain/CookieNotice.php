<?php

declare(strict_types=1);

namespace App\Core\Site\Domain;

/** Bounded plain text per language; the public version changes whenever the stored copy changes. */
final class CookieNotice
{
    public const int TEXT_MAX_LENGTH = 400;

    /** Bump when the standard copy or the category meaning changes. */
    public const int COPY_VERSION = 2;

    private const array CATEGORIES = ['necessary', 'external-media'];

    /**
     * Content addressing keeps overlapping saves from sharing consent for different copy, without a database lock.
     *
     * @param array<string, string> $texts the normalized stored copy
     */
    public static function version(array $texts): string
    {
        ksort($texts);
        $content = json_encode([self::COPY_VERSION, self::CATEGORIES, $texts], \JSON_THROW_ON_ERROR);

        // Letter-only hexadecimal prevents public versions from resembling unmasked telephone numbers.
        return 'v-' . strtr(hash('sha256', $content), '0123456789abcdef', 'abcdefghijklmnop');
    }

    public static function textsProblem(mixed $texts): ?string
    {
        if (!\is_array($texts) || [] !== array_diff(array_keys($texts), Settings::LOCALES)) {
            return 'invalid';
        }

        foreach ($texts as $text) {
            if (!\is_string($text) || 1 === preg_match('/[\p{Cc}\p{Cf}<>]/u', $text)) {
                return 'invalid';
            }

            if (mb_strlen($text) > self::TEXT_MAX_LENGTH) {
                return 'too_long';
            }
        }

        return null;
    }
}
