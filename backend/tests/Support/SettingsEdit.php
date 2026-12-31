<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Core\Site\Domain\Settings;

/**
 * Changes a stored settings row in a test through the validated operations of the model, the way every writer must: the
 * named values replace the stored ones, and an operation runs only when one of its values is named.
 */
final class SettingsEdit
{
    public static function apply(Settings $settings, mixed ...$c): void
    {
        $has = static fn (string ...$names): bool => [] !== array_intersect_key($c, array_flip($names));
        $nullable = static fn (string $name, ?string $stored): ?string => array_key_exists($name, $c) ? $c[$name] : $stored;

        if ($has('siteName', 'defaultLocale', 'locales', 'themePrimary', 'themeSecondary', 'themeTertiary', 'fontPreset', 'accountHeaderLink')) {
            $settings->changeIdentity(
                $c['siteName'] ?? $settings->siteName,
                $c['defaultLocale'] ?? $settings->defaultLocale,
                $c['locales'] ?? $settings->locales,
                $nullable('themePrimary', $settings->themePrimary),
                $nullable('themeSecondary', $settings->themeSecondary),
                $nullable('themeTertiary', $settings->themeTertiary),
                $nullable('fontPreset', $settings->fontPreset),
                $c['accountHeaderLink'] ?? $settings->accountHeaderLink,
            );
        }

        if ($has('legalTerms', 'legalShowTemplateNotice', 'legalRetentionDays', 'contactConfirmation', 'contactNotifyOperator')) {
            $settings->changeContent(
                $c['legalTerms'] ?? $settings->legalTerms,
                $c['legalShowTemplateNotice'] ?? $settings->legalShowTemplateNotice,
                $c['legalRetentionDays'] ?? $settings->legalRetentionDays,
                $c['contactConfirmation'] ?? $settings->contactConfirmation,
                $c['contactNotifyOperator'] ?? $settings->contactNotifyOperator,
            );
        }

        if ($has('antispamChallenge', 'antispamSpamWords')) {
            $settings->changeSecurity($c['antispamChallenge'] ?? $settings->antispamChallenge, $c['antispamSpamWords'] ?? $settings->antispamSpamWords);
        }

        if ($has('budgetIntakePerHour', 'budgetQueueMax')) {
            $settings->changeContactBudgets($c['budgetIntakePerHour'] ?? $settings->budgetIntakePerHour, $c['budgetQueueMax'] ?? $settings->budgetQueueMax);
        }

        if ($has('budgetMailsPerHour')) {
            $settings->changeMailBudget($c['budgetMailsPerHour']);
        }
    }
}
