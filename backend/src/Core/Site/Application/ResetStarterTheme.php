<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

use App\Core\Site\Domain\Settings;

/**
 * Clears the theme seeds of the existing settings row that still hold the exact colours the seeder wrote before #1143
 * (`app:settings:reset-starter-theme`): NULL then means "the design tokens". A seed an operator chose (any other value)
 * and every other field of the row stay untouched. With `$dryRun` nothing is stored.
 */
final readonly class ResetStarterTheme
{
    public const string MISSING = 'missing';

    public const string UNCHANGED = 'unchanged';

    public const string CHANGED = 'changed';

    /** The seeds the seeder wrote before #1143. */
    public const array STARTER_SEEDS = ['primary' => '#0f766e', 'secondary' => '#b45309', 'tertiary' => '#4f46e5'];

    public function __construct(private SiteRepository $site)
    {
    }

    /** @return array{status: string, reset: list<string>} the names of the seeds that were (or, in a dry run, would be) cleared */
    public function __invoke(bool $dryRun): array
    {
        $settings = $this->site->settings();

        if (!$settings instanceof Settings) {
            return ['status' => self::MISSING, 'reset' => []];
        }
        $current = ['primary' => $settings->themePrimary, 'secondary' => $settings->themeSecondary, 'tertiary' => $settings->themeTertiary];
        $reset = array_keys(array_filter($current, static fn (?string $value, string $name): bool => null !== $value && strtolower($value) === self::STARTER_SEEDS[$name], \ARRAY_FILTER_USE_BOTH));

        if ([] === $reset) {
            return ['status' => self::UNCHANGED, 'reset' => []];
        }

        if (!$dryRun) {
            $settings->changeThemeSeeds(...array_map(static fn (?string $value, string $name): ?string => \in_array($name, $reset, true) ? null : $value, $current, array_keys($current)));
            $this->site->saveSettings($settings);
        }

        return ['status' => self::CHANGED, 'reset' => $reset];
    }
}
