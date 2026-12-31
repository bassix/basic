<?php

declare(strict_types=1);

namespace App\Core\Content\Infrastructure\Persistence;

use App\Core\Content\Domain\PageTranslation;
use App\Core\Shared\Application\LocalizedValues;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\SiteLanguages;
use Symfony\Component\String\Slugger\AsciiSlugger;

final class EditorInput
{
    /** @param array<array-key, mixed> $body
     * @param list<string> $keys */
    public static function members(array $body, array $keys, string $path = ''): void
    {
        foreach (array_diff(array_keys($body), $keys) as $key) {
            self::fail($path . $key, 'unknown');
        }
    }

    public static function text(mixed $value, string $path, int $max, bool $required = false): string
    {
        if (!\is_string($value) || !mb_check_encoding($value, 'UTF-8') || mb_strlen($value) > $max || ($required && '' === trim($value)) || 1 === preg_match('/[\p{Cc}\p{Cf}]/u', $value)) {
            self::fail($path, 'invalid');
        }

        return trim($value);
    }

    public static function id(mixed $value, string $path): string
    {
        if (!\is_string($value) || 1 !== preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/D', $value)) {
            self::fail($path, 'invalid');
        }

        return $value;
    }

    public static function version(mixed $value, string $path): int
    {
        if (!\is_int($value) || $value < 1 || $value > 2147483646) {
            self::fail($path, 'invalid');
        }

        return $value;
    }

    public static function flag(mixed $value, string $path): bool
    {
        return \is_bool($value) ? $value : self::fail($path, 'invalid');
    }

    public static function date(mixed $raw, string $path): ?\DateTimeImmutable
    {
        if (null === $raw) {
            return null;
        }

        if (!\is_string($raw) || 1 !== preg_match('/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/D', $raw)) {
            self::fail($path, 'invalid');
        }
        $date = \DateTimeImmutable::createFromFormat('!Y-m-d\TH:i:sP', $raw);

        if (false === $date || false !== \DateTimeImmutable::getLastErrors()) {
            self::fail($path, 'invalid');
        }

        return $date->setTimezone(new \DateTimeZone('UTC'));
    }

    /** @param list<array<string,mixed>> $stored
     * @return non-empty-list<PageTranslation> */
    public static function translations(mixed $raw, SiteLanguages $languages, bool $home, array $stored = []): array
    {
        if (!\is_array($raw) || !array_is_list($raw) || [] === $raw || \count($raw) > 7) {
            self::fail('translations', 'invalid');
        }
        $rows = $seen = [];
        $localized = new LocalizedValues($languages);
        $previous = array_column($stored, null, 'locale');

        foreach ($raw as $row) {
            if (!\is_array($row) || !\is_string($row['locale'] ?? null) || isset($seen[$row['locale']])) {
                self::fail('translations', 'invalid');
            }
            $locale = $row['locale'];
            $path = 'translations.' . $locale . '.';
            self::members(
                $row,
                [
                    'locale',
                    'title',
                    'slug',
                    'slugAutomatic',
                    'excerpt',
                    'eyebrow',
                    'teaserCaption',
                    'seoTitle',
                    'metaDescription',
                    'noindex',
                    'nofollow',
                ],
                $path,
            );
            $seen[$locale] = true;

            if (!$languages->allows($locale)) {
                if ([] !== $localized->reconcile($previous, [$locale => array_diff_key($row, ['locale' => true])])['refused']) {
                    self::fail('translations', LocalizedValues::refusalCode([$locale]));
                }

                continue;
            }
            $title = self::text($row['title'] ?? null, $path . 'title', 200, true);
            $automatic = self::flag($row['slugAutomatic'] ?? true, $path . 'slugAutomatic');
            $slug = $home ? '' : ($automatic ? new AsciiSlugger($locale)->slug($title)->lower()->toString() : self::text($row['slug'] ?? null, $path . 'slug', 160, true));

            if (\strlen($slug) > 160 || (!$home && 1 !== preg_match('/^[a-z0-9]+(?:-[a-z0-9]+)*$/D', $slug))) {
                self::fail($path . 'slug', 'invalid');
            }
            $rows[] = new PageTranslation(
                $locale,
                $title,
                $slug,
                $automatic,
                self::text($row['excerpt'] ?? '', $path . 'excerpt', 300),
                self::text($row['seoTitle'] ?? '', $path . 'seoTitle', 200),
                self::text($row['metaDescription'] ?? '', $path . 'metaDescription', 160),
                self::flag($row['noindex'] ?? false, $path . 'noindex'),
                self::flag($row['nofollow'] ?? false, $path . 'nofollow'),
                self::text($row['eyebrow'] ?? '', $path . 'eyebrow', 200),
                self::text(array_key_exists('teaserCaption', $row) ? ($row['teaserCaption'] ?? '') : ($previous[$locale]['teaserCaption'] ?? ''), $path . 'teaserCaption', 2000),
            );
        }

        if ([] === $rows) {
            self::fail('translations', 'invalid');
        }

        return $rows;
    }

    public static function fail(string $path, string $code): never
    {
        throw new Rejected(Rejection::Validation, violations: [['field' => $path, 'propertyPath' => $path, 'code' => $code, 'message' => $code]]);
    }
}
