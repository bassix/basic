<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

use App\Core\Shared\Application\LocalizedValues;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\SiteLanguages;
use App\Core\Shared\Application\UsagePolicy;
use App\Core\Shared\Application\UsagePrivacyText;
use App\Core\Shared\Module\ModuleRegistry;
use App\Core\Site\Domain\Settings;
use Symfony\Component\Lock\LockFactory;

/**
 * The settings areas for the admin (R-32-22, R-33-20): `read` shows one area, `replace` checks a submitted area and
 * stores only its fields; the other areas keep their stored values. Readers (GetSite, SettingsAntiSpam, MailBudget,
 * PlanContactMails) load the row per request, so the next request already works with the new values. The area
 * `content` also reports `legal.termsAvailable` (read only): whether a terms document exists for the default language,
 * read from the same source as the legal API. `legal.terms` can be switched on only then (R-23-03); switching it off
 * and keeping it on are always allowed. Usage acknowledgements are request-only and checked before any field
 * changes (R-34-40); a refused transition leaves the complete area unchanged.
 */
final readonly class AdministerSettings
{
    public function __construct(
        private SiteRepository $site,
        private LegalContent $legal,
        private LockFactory $locks,
        private ?\App\Core\Shared\Application\ModuleGate $modules = null,
        private ?UsagePolicy $usage = null,
        private ?UsagePrivacyText $privacy = null,
        private ?ShareImages $shareImages = null,
    ) {
    }

    /** @return array<string, mixed>|null the area, null while the settings row is missing */
    public function read(string $area): ?array
    {
        $settings = $this->site->settings();

        return $settings instanceof Settings ? $this->shown($area, $settings) : null;
    }

    /**
     * @param array<array-key, mixed> $payload
     *
     * @return array<string, mixed>|null the stored area, null while the settings row is missing
     */
    public function replace(string $area, array $payload, bool $partial = false): ?array
    {
        $lock = $this->locks->createLock('site-settings');
        $lock->acquire(true);

        try {
            return $this->shareImages instanceof ShareImages
                ? $this->shareImages->locked(fn (): ?array => $this->replaceLocked($area, $payload, $partial))
                : $this->replaceLocked($area, $payload, $partial);
        } finally {
            $lock->release();
        }
    }

    /**
     * @param array<array-key, mixed> $payload
     *
     * @return array<string, mixed>|null
     */
    private function replaceLocked(string $area, array $payload, bool $partial = false): ?array
    {
        $stored = $this->site->settings(fresh: true);

        if (!$stored instanceof Settings) {
            return null;
        }
        $confirmUsage = $payload['confirmUsage'] ?? false;
        $confirmPrivacySignals = $payload['confirmPrivacySignals'] ?? false;

        if ('security' === $area) {
            foreach (['confirmUsage', 'confirmPrivacySignals'] as $field) {
                if (\array_key_exists($field, $payload) && !\is_bool($payload[$field])) {
                    throw new Rejected(Rejection::Validation, violations: [['field' => $field, 'code' => 'invalid']]);
                }
                unset($payload[$field]);
            }
        }

        if (\in_array($area, ['content', 'legal'], true) && \is_array($payload['cookieNotice']['texts'] ?? null)) {
            $values = new LocalizedValues(new SiteLanguages($stored->locales));
            $payload['cookieNotice']['texts'] = $values->map(
                $stored->cookieNoticeTexts,
                $payload['cookieNotice']['texts'],
                'cookieNotice.texts',
            );
        }
        $values = SettingsAreas::check($area, $payload, $this->modules?->isActive(ModuleRegistry::CUSTOMERS) ?? false, ($partial || isset(SettingsAreas::LEGACY[$area])) ? $stored : null);

        if ('security' === $area) {
            if ($this->modules instanceof \App\Core\Shared\Application\ModuleGate
                && isset($values['usageEnabled']) && $values['usageEnabled'] !== $this->modules->isActive(ModuleRegistry::STATISTICS)) {
                throw new Rejected(Rejection::Validation, violations: [['field' => 'usage.enabled', 'code' => 'module_command_required']]);
            }
            $this->confirmUsageChanges($stored, $values, true === $confirmUsage, true === $confirmPrivacySignals);
        }

        if (true === ($values['legalTerms'] ?? null) && !$stored->legalTerms && !$this->termsAvailable($stored)) {
            throw new Rejected(Rejection::Validation, violations: [['field' => 'legal.terms', 'code' => 'invalid']]);
        }

        if (\is_string($values['defaultShareImage'] ?? null) && !($this->shareImages?->usable($values['defaultShareImage'], $stored->defaultLocale) ?? false)) {
            throw new Rejected(Rejection::Validation, violations: [['field' => 'defaultShareImage', 'code' => 'invalid']]);
        }
        $this->apply(SettingsAreas::LEGACY[$area] ?? $area, $stored, $values);
        $this->site->saveSettings($stored);

        return $this->shown($area, $stored);
    }

    /** @param array<string, mixed> $values */
    private function confirmUsageChanges(Settings $stored, array $values, bool $confirmed, bool $privacyConfirmed): void
    {
        $enabled = $this->modules?->isActive(ModuleRegistry::STATISTICS) ?? $stored->usageEnabled ?? $this->usage?->enabled() ?? false;
        $respect = $stored->usageRespectPrivacySignals ?? $this->usage?->respectPrivacySignals() ?? true;
        $enabling = true === ($values['usageEnabled'] ?? null) && !$enabled;
        $ignoringSignals = false === ($values['usageRespectPrivacySignals'] ?? null) && $respect;
        $violations = [];

        if ($enabling && !$confirmed) {
            $violations[] = ['field' => 'confirmUsage', 'code' => 'confirmation_required'];
        }

        if ($ignoringSignals && !$privacyConfirmed) {
            $violations[] = ['field' => 'confirmPrivacySignals', 'code' => 'confirmation_required'];
        }

        if ([] !== $violations) {
            throw new Rejected(Rejection::Validation, violations: $violations);
        }
    }

    /**
     * The checked values of an area go through the operation of that area (ARCH-03); the check delivers every field of
     * the area, only `accountHeaderLink` may be left out and then keeps the stored value. The operation checks the
     * domain invariants once more before it assigns.
     *
     * @param array<string, mixed> $values the checked values by Settings property
     */
    private function apply(string $area, Settings $settings, array $values): void
    {
        if (\array_key_exists('defaultShareImage', $values)) {
            $settings->changeDefaultShareImage($values['defaultShareImage']);
            unset($values['defaultShareImage']);
        }

        if ('content' === $area) {
            $settings->changeCookieNotice(
                $values['cookieNoticeEnabled'] ?? $settings->cookieNoticeEnabled,
                $values['cookieNoticeTexts'] ?? $settings->cookieNoticeTexts,
            );
            unset($values['cookieNoticeEnabled'], $values['cookieNoticeTexts']);
        }

        if (\is_string($values['registration'] ?? null)) {
            $settings->changeRegistration($values['registration']);
            unset($values['registration']);
        }

        if ('content' === $area) {
            $settings->changeComments(
                $values['commentsDefaultOpen'] ?? $settings->commentsDefaultOpen,
                $values['commentsCustomersOnly'] ?? $settings->commentsCustomersOnly,
                $values['commentsNotifyOperator'] ?? $settings->commentsNotifyOperator,
            );
            unset($values['commentsDefaultOpen'], $values['commentsCustomersOnly'], $values['commentsNotifyOperator']);
        }
        match ($area) {
            'identity' => $settings->changeIdentity(...[...['accountHeaderLink' => $settings->accountHeaderLink], ...$values]),
            'content'  => $settings->changeContent(...$values),
            default    => $this->applySecurity($settings, $values),
        };
    }

    /**
     * The security area carries three model areas: the challenge with the spam words, the contact budgets and the mail
     * budget; `SettingsAreas::check` has already refused every value the operations would refuse.
     *
     * @param array<string, mixed> $values
     */
    private function applySecurity(Settings $settings, array $values): void
    {
        $settings->changeRememberDays($values['rememberDays'] ?? $settings->rememberDays);
        $settings->changeSecurity($values['antispamChallenge'], $values['antispamSpamWords']);
        $settings->changeContactBudgets($values['budgetIntakePerHour'], $values['budgetQueueMax']);
        $settings->changeMailBudget($values['budgetMailsPerHour']);

        if ([] !== array_intersect(['usageEnabled', 'usageRetentionDays', 'usageRespectPrivacySignals'], array_keys($values))) {
            if ($this->modules instanceof \App\Core\Shared\Application\ModuleGate) {
                $settings->changeUsagePreferences(
                    $values['usageRetentionDays'] ?? $settings->usageRetentionDays ?? $this->usage?->retentionDays() ?? 400,
                    $values['usageRespectPrivacySignals'] ?? $settings->usageRespectPrivacySignals ?? $this->usage?->respectPrivacySignals() ?? true,
                );

                return;
            }
            $settings->changeUsage(
                $values['usageEnabled'] ?? $this->usage?->enabled() ?? false,
                $values['usageRetentionDays'] ?? $settings->usageRetentionDays ?? $this->usage?->retentionDays() ?? 400,
                $values['usageRespectPrivacySignals'] ?? $settings->usageRespectPrivacySignals ?? $this->usage?->respectPrivacySignals() ?? true,
            );
        }
    }

    /** @return array<string, mixed> */
    private function shown(string $area, Settings $settings): array
    {
        $record = SettingsAreas::of($area, $settings, $this->modules?->isActive(ModuleRegistry::CUSTOMERS) ?? false);

        if (\in_array($area, ['content', 'legal'], true) && \is_array($record['legal'] ?? null)) {
            $record['legal']['termsAvailable'] = $this->termsAvailable($settings);
            $record['cookieNotice']['customPrivacy'] = $this->ownPrivacyText($settings);
            $record['cookieNotice']['locales'] = $settings->locales;
        }

        if ('security' === $area) {
            $days = $settings->usageRetentionDays ?? $this->usage?->retentionDays() ?? 400;
            $respect = $settings->usageRespectPrivacySignals ?? $this->usage?->respectPrivacySignals() ?? true;
            $record['usage'] = [
                'enabled'               => $this->modules?->isActive(ModuleRegistry::STATISTICS) ?? $settings->usageEnabled ?? $this->usage?->enabled() ?? false,
                'retentionDays'         => $days,
                'respectPrivacySignals' => $respect,
            ];
            $record['usagePrivacy'] = [
                'templates' => $this->privacy?->templates($days, $respect) ?? [],
                'ownText'   => $this->ownPrivacyText($settings),
            ];
        }

        return $record;
    }

    private function termsAvailable(Settings $settings): bool
    {
        return null !== $this->legal->find($settings->defaultLocale, GetLegalPage::TERMS);
    }

    private function ownPrivacyText(Settings $settings): bool
    {
        foreach ($settings->locales as $locale) {
            $source = $this->legal->find($locale, 'privacy');

            if (false === ($source['template'] ?? true)) {
                return true;
            }
        }

        return false;
    }
}
