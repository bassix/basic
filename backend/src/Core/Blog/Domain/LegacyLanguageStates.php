<?php

declare(strict_types=1);

namespace App\Core\Blog\Domain;

/**
 * The state of each language of a content row that has no `content_language_state` rows yet: the mapping of R-32-82,
 * one pure function. The read fallback, the first change of a content (materialisation) and the dry-run of the upgrade
 * command (package 6) all use it. A language without a translation row is `absent`; no language is `not_planned`.
 */
final class LegacyLanguageStates
{
    /** @param list<string> $translated locales that have a translation row
     * @return array<string, LanguageStatus> by locale, translated locales only */
    public static function derive(string $status, ?\DateTimeImmutable $publishedAt, array $translated, \DateTimeImmutable $now): array
    {
        $state = match (true) {
            'published' === $status && $publishedAt instanceof \DateTimeImmutable && $publishedAt > $now => LanguageStatus::Scheduled,
            'published' === $status                                                                      => LanguageStatus::Published,
            default                                                                                      => LanguageStatus::Draft,
        };
        sort($translated);

        return array_fill_keys($translated, $state);
    }
}
