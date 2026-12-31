<?php

declare(strict_types=1);

namespace App\Core\Insights\Infrastructure;

use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Application\ModuleSettings;
use App\Core\Shared\Application\SiteSetup;
use App\Core\Shared\Application\UsagePolicy;
use App\Core\Shared\Module\ModuleRegistry;
use Symfony\Component\DependencyInjection\Attribute\Autowire;

/** ModuleGate owns activation; stored retention/privacy preferences keep their configuration fallback. */
final readonly class SettingsUsagePolicy implements UsagePolicy
{
    public function __construct(
        private ModuleSettings $settings,
        private ModuleGate $modules,
        private SiteSetup $setup,
        #[Autowire('%app.insights.retention_days%')]
        private int $defaultRetentionDays = 400,
        #[Autowire('%app.insights.respect_gpc%')]
        private bool $defaultRespectPrivacySignals = true,
    ) {
        $this->checkedDays($defaultRetentionDays);
    }

    public function enabled(): bool
    {
        return $this->modules->isActive(ModuleRegistry::STATISTICS);
    }

    public function retentionDays(): int
    {
        return $this->checkedDays($this->preferences()['retentionDays'] ?? $this->defaultRetentionDays);
    }

    public function respectPrivacySignals(): bool
    {
        return $this->preferences()['respectPrivacySignals'] ?? $this->defaultRespectPrivacySignals;
    }

    private function checkedDays(int $days): int
    {
        if ($days < 1 || $days > 3650) {
            throw new \InvalidArgumentException('Invalid insights retention.');
        }

        return $days;
    }

    /** @return array<string, mixed> */
    private function preferences(): array
    {
        return $this->setup->hasSettings() ? $this->settings->read(ModuleRegistry::STATISTICS) : [];
    }
}
