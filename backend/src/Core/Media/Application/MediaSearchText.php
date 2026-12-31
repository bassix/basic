<?php

declare(strict_types=1);

namespace App\Core\Media\Application;

use App\Core\Shared\Domain\ComposedText;

/** Identical normalization for indexed text and literal search input on every engine. */
final class MediaSearchText
{
    public static function normalize(string $text): string
    {
        $text = ComposedText::of($text);

        return mb_strtolower($text);
    }

    public static function filename(?string $name): ?string
    {
        $name = strip_tags(mb_scrub($name ?? ''));
        $parts = preg_split('~[/\\\\]~u', $name);
        $name = false === $parts || [] === $parts ? '' : end($parts);
        $name = preg_replace('/[\p{Cc}\p{Cf}]/u', '', $name) ?? '';

        $name = ComposedText::of($name);
        $name = trim(mb_substr(trim($name), 0, 255));

        return '' === $name || '.' === $name || '..' === $name ? null : $name;
    }

    public static function stem(string $name): string
    {
        $name = self::filename($name) ?? '';

        return preg_replace('/\.[^.]*$/u', '', $name) ?? $name;
    }

    public static function extension(string $name): string
    {
        $name = self::filename($name) ?? '';

        return 1 === preg_match('/\.([^.]+)$/u', $name, $match) ? $match[1] : '';
    }
}
