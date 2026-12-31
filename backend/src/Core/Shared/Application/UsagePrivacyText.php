<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

/** One source of the seven-language privacy proposal for the confirmation and the shipped legal template. */
interface UsagePrivacyText
{
    /** @return array<string, string> locale => copyable Markdown */
    public function templates(int $days, bool $respectPrivacySignals): array;

    public function apply(string $markdown, string $locale, int $days, bool $respectPrivacySignals): string;
}
