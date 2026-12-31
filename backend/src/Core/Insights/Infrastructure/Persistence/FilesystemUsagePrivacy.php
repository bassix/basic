<?php

declare(strict_types=1);

namespace App\Core\Insights\Infrastructure\Persistence;

use App\Core\Insights\Application\UsagePrivacy;
use Symfony\Component\DependencyInjection\Attribute\Autowire;

/** The wording of docs/insights-privacy-text.md, parameterised for the policy actually applied to visits. */
final readonly class FilesystemUsagePrivacy implements UsagePrivacy
{
    /** @var array<string, array{
     *     fonts: string,
     *     originalFonts: string,
     *     section: string,
     *     row: string,
     *     signal: string,
     *     counted: string,
     *     retentionAnchor: string,
     * }> */
    private array $texts;

    public function __construct(#[Autowire('%kernel.project_dir%/../content/insights-privacy.json')] string $file)
    {
        $source = is_file($file) && is_readable($file) ? file_get_contents($file) : false;
        $this->texts = false === $source ? [] : json_decode($source, true, flags: \JSON_THROW_ON_ERROR);
    }

    public function templates(int $days, bool $respectPrivacySignals): array
    {
        $templates = [];

        foreach ($this->texts as $locale => $text) {
            $templates[$locale] = $this->wording($text['fonts'] . "\n\n" . $text['section'] . "\n\n" . $text['row'], $locale, $days, $respectPrivacySignals);
        }

        return $templates;
    }

    public function apply(string $markdown, string $locale, int $days, bool $respectPrivacySignals): string
    {
        $text = $this->texts[$locale] ?? $this->texts['en'];
        $markdown = str_replace($text['originalFonts'], $text['fonts'] . "\n\n" . $text['section'], $markdown);
        $markdown = str_replace($text['retentionAnchor'], $text['row'] . "\n" . $text['retentionAnchor'], $markdown);

        return $this->wording($markdown, $locale, $days, $respectPrivacySignals);
    }

    private function wording(string $text, string $locale, int $days, bool $respectPrivacySignals): string
    {
        $text = str_replace('400', (string) $days, $text);
        $copy = $this->texts[$locale] ?? $this->texts['en'];

        return $respectPrivacySignals ? $text : str_replace($copy['signal'], $copy['counted'], $text);
    }
}
