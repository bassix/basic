<?php

declare(strict_types=1);

namespace App\Core\Site\Infrastructure\Persistence;

use App\Core\Shared\Application\Seeder;
use App\Core\Site\Domain\Settings;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;

/**
 * Demo settings. The contact and anti-spam values are the plan defaults (R-95-18: 50 requests/h, 250 queued, 25 mails/h;
 * R-95-19: confirmation off); no typeface preset, so the demo shows the project typeface of the token file (#361). An
 * existing row is never changed. The theme seeds stay NULL: NULL means "the design tokens" (`design/tokens.json` of the
 * starter or the build-out), so no starter colour overrides a build-out brand on the site or in mails (#1143). The languages and the site name come from the parameters `app.default_locale`,
 * `app.locales` and `app.site_name` (`config/services.yaml`); a build-out overrides them in `config/project/services.yaml`.
 * An existing row follows the languages through `app:settings:sync-locales` (#1094); the starter theme seeds of rows seeded before #1143 are cleared by `app:settings:reset-starter-theme`.
 */
final readonly class SettingsSeeder implements Seeder
{
    /** @param list<string> $locales */
    public function __construct(
        private EntityManagerInterface $em,
        private \App\Core\Site\Application\SiteRepository $site,
        #[Autowire('%app.default_locale%')]
        private string $defaultLocale = 'en',
        #[Autowire('%app.locales%')]
        private array $locales = Settings::LOCALES,
        #[Autowire('%app.site_name%')]
        private string $siteName = 'Basic Demo',
        #[Autowire('%app.insights.retention_days%')]
        private int $usageRetentionDays = 400,
        #[Autowire('%app.insights.respect_gpc%')]
        private bool $usageRespectPrivacySignals = true,
    ) {
    }

    public function seed(): void
    {
        if (null !== $this->em->find(Settings::class, 1)) {
            return;
        }

        $settings = new Settings(
            $this->siteName,
            $this->defaultLocale,
            $this->locales,
            'Europe/Berlin',
            null,
            null,
            null,
            null,
            contactConfirmation: false,
            contactNotifyOperator: true,
            contactRetentionDays: 365,
            antispamChallenge: 'off',
            antispamSpamWords: [],
            budgetIntakePerHour: 50,
            budgetQueueMax: 250,
            budgetMailsPerHour: 25,
        );
        $settings->changeUsagePreferences($this->usageRetentionDays, $this->usageRespectPrivacySignals);
        $this->em->persist($settings);
        $this->site->saveSettings($settings);
    }
}
