<?php

declare(strict_types=1);

namespace App\Tests\Integration\Site;

use App\Core\Site\Domain\Settings;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;

/** The seeded languages follow the build-out parameters `app.locales` and `app.default_locale` (#1022). */
final class SettingsSeederLocalesTest extends KernelTestCase
{
    public function testUsageParametersStartANewRowAndNeverOverwriteASavedChoice(): void
    {
        self::bootKernel();
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $seeder = new SettingsSeeder($em, self::getContainer()->get(\App\Core\Site\Application\SiteRepository::class), usageRetentionDays: 180, usageRespectPrivacySignals: false);
        $seeder->seed();
        $settings = $em->find(Settings::class, 1);
        self::assertInstanceOf(Settings::class, $settings);
        self::assertNull($settings->usageEnabled);
        self::assertSame(180, $settings->usageRetentionDays);
        self::assertFalse($settings->usageRespectPrivacySignals);
        $settings->changeUsage(false, 90, true);
        self::getContainer()->get(\App\Core\Site\Application\SiteRepository::class)->saveSettings($settings);
        $em->clear();
        $seeder->seed();
        $stored = self::getContainer()->get(\App\Core\Site\Application\SiteRepository::class)->settings();
        self::assertInstanceOf(Settings::class, $stored);
        self::assertFalse($stored->usageEnabled);
        self::assertSame(90, $stored->usageRetentionDays);
        self::assertTrue($stored->usageRespectPrivacySignals);
    }

    public function testNewSiteRowKeepsPreferencesAlreadyOwnedByAModule(): void
    {
        $container = self::getContainer();
        $store = $container->get(\App\Core\Shared\Application\ModuleSettings::class);
        $store->save('contact', ['confirmation' => true]);
        $container->get(SettingsSeeder::class)->seed();
        self::assertTrue($container->get(\App\Core\Site\Application\SiteRepository::class)->settings()?->contactConfirmation);
        self::assertSame(1, (int) $container->get(\Doctrine\DBAL\Connection::class)->fetchOne("SELECT version FROM module_settings WHERE module = 'contact' AND setting_key = 'confirmation'"));
    }

    public function testStarterDefaultKeepsSevenLanguagesWithEnglish(): void
    {
        $settings = $this->seeded();

        self::assertSame('en', $settings->defaultLocale);
        self::assertSame(['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'], $settings->locales);
    }

    public function testBuildOutSeedsReducedLanguagesWithGermanDefault(): void
    {
        $settings = $this->seeded('de', ['de', 'en', 'fr', 'it', 'nl']);

        self::assertSame('de', $settings->defaultLocale);
        self::assertSame(['de', 'en', 'fr', 'it', 'nl'], $settings->locales);
    }

    /** Starts from an empty settings row, so the result never depends on the order of tests or on earlier data. */
    /** @param list<string> $locales */
    private function seeded(?string $default = null, array $locales = []): Settings
    {
        self::bootKernel();
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $existing = $em->find(Settings::class, 1);

        if (null !== $existing) {
            $em->remove($existing);
            $em->flush();
        }
        $seeder = null === $default ? self::getContainer()->get(SettingsSeeder::class) : new SettingsSeeder($em, self::getContainer()->get(\App\Core\Site\Application\SiteRepository::class), $default, $locales);
        $seeder->seed();
        $em->clear();
        $settings = $em->find(Settings::class, 1);
        self::assertInstanceOf(Settings::class, $settings);

        return $settings;
    }
}
