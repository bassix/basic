<?php

declare(strict_types=1);

namespace App\Tests\Unit\Site;

use App\Core\Insights\Application\InsightsPolicy;
use App\Core\Insights\Infrastructure\Persistence\FilesystemUsagePrivacy;
use App\Core\Insights\Infrastructure\SettingsUsagePolicy;
use App\Core\Shared\Application\ModuleSettings;
use App\Core\Site\Domain\Settings;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class UsagePolicyTest extends TestCase
{
    use \App\Tests\Support\StatisticsModules;

    public function testAnInactiveModuleStartsOffWithPrivacySignalsRespected(): void
    {
        $policy = new SettingsUsagePolicy(self::createStub(ModuleSettings::class), self::statisticsModules(false), self::siteSetup(false));
        self::assertFalse($policy->enabled());
        self::assertSame(400, $policy->retentionDays());
        self::assertTrue($policy->respectPrivacySignals());
    }

    public function testMissingRetentionUsesConfiguredDaysAndKeepsStoredPrivacyChoice(): void
    {
        $preferences = self::createStub(ModuleSettings::class);
        $preferences->method('read')->willReturnMap([['statistics', ['respectPrivacySignals' => false]]]);
        $policy = new SettingsUsagePolicy($preferences, self::statisticsModules(true), self::siteSetup(), 123);

        self::assertSame(123, $policy->retentionDays());
        self::assertFalse($policy->respectPrivacySignals());
    }

    public function testStoredChoicesWinOverConfigurationIncludingAnExplicitFalse(): void
    {
        $settings = new Settings('Site', 'en', ['en'], 'UTC');
        $preferences = self::createStub(ModuleSettings::class);
        $preferences->method('read')->willReturnCallback(static fn (string $module): array => $settings->preferences()[$module]);
        $stored = new SettingsUsagePolicy($preferences, self::statisticsModules(true), self::siteSetup(), 600, false);
        $policy = new InsightsPolicy($stored);
        self::assertTrue($policy->enabled());
        self::assertSame(600, $policy->retentionDays());
        self::assertFalse($policy->respectPrivacySignals());

        $settings->changeUsage(false, 1, true);
        self::assertTrue($policy->enabled());
        self::assertSame(1, $policy->retentionDays());
        self::assertTrue($policy->respectPrivacySignals());
        $settings->changeUsage(true, Settings::RETENTION_DAYS_MAX, false);
        self::assertTrue($policy->enabled());
        self::assertSame(Settings::RETENTION_DAYS_MAX, $policy->retentionDays());
        self::assertFalse($policy->respectPrivacySignals());
    }

    public function testAnInvalidRetentionDoesNotPartiallyChangeThePolicy(): void
    {
        $settings = new Settings('Site', 'en', ['en'], 'UTC');
        $settings->changeUsage(false, 400, true);

        foreach ([0, Settings::RETENTION_DAYS_MAX + 1] as $days) {
            try {
                $settings->changeUsage(true, $days, false);
                self::fail('An out-of-range retention must be refused.');
            } catch (\InvalidArgumentException) {
                self::assertFalse($settings->usageEnabled);
                self::assertSame(400, $settings->usageRetentionDays);
                self::assertTrue($settings->usageRespectPrivacySignals);
            }
        }
    }

    public function testPrivacyProposalAndRenderedTemplateUseTheChosenPolicyInEveryLanguage(): void
    {
        $root = \dirname(__DIR__, 4) . '/content';
        $privacy = new FilesystemUsagePrivacy($root . '/insights-privacy.json');
        $respecting = $privacy->templates(400, true);
        $counting = $privacy->templates(3650, false);
        $respectingSameDays = $privacy->templates(3650, true);
        self::assertSame(Settings::LOCALES, array_keys($respecting));

        foreach (Settings::LOCALES as $locale) {
            $source = (string) file_get_contents($root . '/legal/' . $locale . '/privacy.md');
            $rendered = $privacy->apply($source, $locale, 3650, false);
            self::assertNotSame($respectingSameDays[$locale], $counting[$locale]);
            self::assertStringContainsString('3650', $rendered);
            self::assertStringNotContainsString('400', $rendered);
            self::assertStringContainsString('Global Privacy Control', $rendered);
            self::assertStringNotContainsString('app.insights.', $rendered);
            self::assertStringNotContainsString('Sec-GPC', $rendered);
            self::assertStringNotContainsString('DNT: 1', $rendered);
            self::assertStringContainsString('TDDDG', $rendered);
            self::assertSame(substr_count($source, '## ') + 1, substr_count($rendered, '## '));
            self::assertSame(substr_count($source, "\n|") + 1, substr_count($rendered, "\n|"));
        }
    }
}
