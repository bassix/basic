<?php

declare(strict_types=1);

namespace App\Core\Fixtures;

/** Optional listing text is consumed only by the v4 writer, through PageTranslation's validation. */
final readonly class DemoListingText
{
    /** @param array<string, mixed> $node */
    public static function seoTitle(array $node, string $locale): string
    {
        return self::seoText($node, 'seoTitle', $locale);
    }

    /** @param array<string, mixed> $node */
    public static function metaDescription(array $node, string $locale): string
    {
        return self::seoText($node, 'metaDescription', $locale);
    }

    /** @param array<string, mixed> $node */
    public static function eyebrow(array $node, string $locale): string
    {
        $texts = $node['eyebrow'] ?? [];

        if (!\is_array($texts) || (\array_key_exists($locale, $texts) && !\is_string($texts[$locale]))) {
            throw new \InvalidArgumentException('A page eyebrow must contain text by language.');
        }

        return $texts[$locale] ?? '';
    }

    /** @param array<string, mixed> $node */
    public static function excerpt(array $node, string $locale): string
    {
        $texts = $node['excerpt'] ?? [];

        if (!\is_array($texts) || (\array_key_exists($locale, $texts) && !\is_string($texts[$locale]))) {
            throw new \InvalidArgumentException('A listing excerpt must contain text by language.');
        }

        return $texts[$locale] ?? '';
    }

    /** @param array<string, mixed> $node */
    private static function seoText(array $node, string $field, string $locale): string
    {
        $texts = $node[$field] ?? [];

        if (!\is_array($texts) || (\array_key_exists($locale, $texts) && !\is_string($texts[$locale]))) {
            throw new \InvalidArgumentException('A listing ' . $field . ' must contain text by language.');
        }

        return $texts[$locale] ?? '';
    }
}
