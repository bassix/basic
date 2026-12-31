<?php

declare(strict_types=1);

namespace App\Core\Blog\Domain;

use App\Core\Shared\Domain\ComposedText;

/** Shared bounds for blog content and taxonomy; values never enter exception messages. */
final class BlogContent
{
    public const array LOCALES = ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'];

    public static function translation(string $locale, string $slug): void
    {
        if (!\in_array($locale, self::LOCALES, true) || \strlen($slug) > 160 || 1 !== preg_match('/^[a-z0-9]+(?:-[a-z0-9]+)*$/D', $slug)) {
            throw new \InvalidArgumentException('Invalid translation locale or slug.');
        }
    }

    public static function displayText(string $value, int $limit, bool $required = true): string
    {
        self::text($value, $limit, $required);
        $composed = ComposedText::of($value);

        if ($composed !== $value) {
            self::text($composed, $limit, $required);
        }

        return $composed;
    }

    public static function text(string $value, int $limit, bool $required = true): void
    {
        if (!mb_check_encoding($value, 'UTF-8') || mb_strlen($value) > $limit || ($required && '' === trim($value)) || 1 === preg_match('/[\p{Cc}\x{2028}\x{2029}]/u', $value)) {
            throw new \InvalidArgumentException('Invalid blog text.');
        }
    }

    public static function uuid(string $id): void
    {
        if (1 !== preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/D', $id)) {
            throw new \InvalidArgumentException('Invalid blog reference.');
        }
    }
}
