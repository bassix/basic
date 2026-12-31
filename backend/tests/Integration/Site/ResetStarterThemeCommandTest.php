<?php

declare(strict_types=1);

namespace App\Tests\Integration\Site;

use App\Core\Site\Application\ResetStarterTheme;
use App\Core\Site\Application\SiteRepository;
use App\Core\Site\Domain\Settings;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Core\Site\Presentation\Console\ResetStarterThemeCommand;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Console\Output\BufferedOutput;

/** A fresh seed carries no theme seed, and `app:settings:reset-starter-theme` clears only the old exact starter defaults (#1143). */
#[Group('critical')]
final class ResetStarterThemeCommandTest extends KernelTestCase
{
    public function testAFreshSeedWritesNoThemeSeeds(): void
    {
        $this->freshRow();
        $row = $this->stored();

        self::assertSame([null, null, null], [$row->themePrimary, $row->themeSecondary, $row->themeTertiary]);
    }

    public function testOnlyTheExactStarterDefaultsAreClearedAndADryRunWritesNothing(): void
    {
        $this->freshRow();
        $row = $this->stored();
        $row->changeThemeSeeds('#0F766E', '#123456', '#4f46e5');
        self::getContainer()->get(EntityManagerInterface::class)->flush();

        [$text] = $this->reset(true);
        self::assertStringContainsString('theme seed primary: #0f766e -> NULL', $text);
        self::assertStringContainsString('Dry run', $text);
        self::assertSame(['#0F766E', '#123456', '#4f46e5'], $this->seeds());

        [$text] = $this->reset(false);
        self::assertStringContainsString('theme seed tertiary: #4f46e5 -> NULL', $text);
        self::assertStringNotContainsString('secondary', $text);
        self::assertSame([null, '#123456', null], $this->seeds(), 'The operator colour stays.');
        self::assertSame('Own Name', $this->stored()->siteName);

        self::assertStringContainsString('Nothing to reset', $this->reset(false)[0]);
    }

    private function freshRow(): void
    {
        self::bootKernel();
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $existing = $em->find(Settings::class, 1);

        if (null !== $existing) {
            $em->remove($existing);
            $em->flush();
        }
        new SettingsSeeder($em, self::getContainer()->get(SiteRepository::class), 'en', Settings::LOCALES, 'Own Name')->seed();
    }

    private function stored(): Settings
    {
        $row = self::getContainer()->get(EntityManagerInterface::class)->find(Settings::class, 1);
        self::assertInstanceOf(Settings::class, $row);

        return $row;
    }

    /** @return list<?string> */
    private function seeds(): array
    {
        self::getContainer()->get(EntityManagerInterface::class)->clear();
        $row = $this->stored();

        return [$row->themePrimary, $row->themeSecondary, $row->themeTertiary];
    }

    /** @return array{string} */
    private function reset(bool $dryRun): array
    {
        self::getContainer()->get(EntityManagerInterface::class)->clear();
        $output = new BufferedOutput();
        (new ResetStarterThemeCommand(new ResetStarterTheme(self::getContainer()->get(SiteRepository::class))))($output, $dryRun);

        return [$output->fetch()];
    }
}
