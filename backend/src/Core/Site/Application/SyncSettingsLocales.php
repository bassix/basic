<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

use App\Core\Site\Domain\Settings;

/**
 * Aligns the languages of the existing settings row with the configured ones (#1094, `app:settings:sync-locales`):
 * `default_locale` and `locales` only, nothing else of the row. The result names what differs; with `$dryRun` nothing is
 * stored.
 */
final readonly class SyncSettingsLocales
{
    public const string MISSING = 'missing';

    public const string IN_SYNC = 'in_sync';

    public const string CHANGED = 'changed';

    public const string INVALID = 'invalid';

    public function __construct(private SiteRepository $site)
    {
    }

    /**
     * @param list<string> $locales
     *
     * @return array{status: string, from: array{default: string, locales: list<string>}|null, to: array{default: string, locales: list<string>}}
     */
    public function __invoke(string $defaultLocale, array $locales, bool $dryRun): array
    {
        $to = ['default' => $defaultLocale, 'locales' => array_values(array_unique($locales))];
        $settings = $this->site->settings();

        if (!$settings instanceof Settings) {
            return ['status' => self::MISSING, 'from' => null, 'to' => $to];
        }
        $from = ['default' => $settings->defaultLocale, 'locales' => $settings->locales];

        if ($from === $to) {
            return ['status' => self::IN_SYNC, 'from' => $from, 'to' => $to];
        }

        try {
            $settings->changeLocales($to['default'], $to['locales']);
        } catch (\InvalidArgumentException) {
            return ['status' => self::INVALID, 'from' => $from, 'to' => $to];
        }

        if (!$dryRun) {
            $this->site->saveSettings($settings);
        }

        return ['status' => self::CHANGED, 'from' => $from, 'to' => $to];
    }
}
