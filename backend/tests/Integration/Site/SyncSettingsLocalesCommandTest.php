<?php

declare(strict_types=1);

namespace App\Tests\Integration\Site;

use App\Core\Site\Application\SiteRepository;
use App\Core\Site\Application\SyncSettingsLocales;
use App\Core\Site\Domain\Settings;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Core\Site\Presentation\Console\SyncSettingsLocalesCommand;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Output\BufferedOutput;

/** `app:settings:sync-locales` (#1094): an existing row follows the configured languages, only those two fields change. */
final class SyncSettingsLocalesCommandTest extends KernelTestCase
{
    public function testDryRunReportsAndWritesNothingThenTheSyncChangesOnlyTheLanguages(): void
    {
        $this->seededWithSevenLanguages();

        [$code, $text] = $this->sync('de', ['de', 'en', 'fr'], dryRun: true);
        self::assertSame(Command::SUCCESS, $code);
        self::assertStringContainsString('default_locale: en -> de', $text);
        self::assertStringContainsString('Dry run', $text);
        self::assertSame('en', $this->stored()->defaultLocale);

        [$code, $text] = $this->sync('de', ['de', 'en', 'fr']);
        $row = $this->stored();
        self::assertSame(Command::SUCCESS, $code);
        self::assertStringContainsString('locales: en,de,pl,fr,es,nl,it -> de,en,fr', $text);
        self::assertSame('de', $row->defaultLocale);
        self::assertSame(['de', 'en', 'fr'], $row->locales);
        self::assertSame('Own Name', $row->siteName);
        self::assertSame(77, $row->budgetMailsPerHour);

        self::assertStringContainsString('Already in sync', $this->sync('de', ['de', 'en', 'fr'])[1]);
    }

    public function testInvalidConfigurationWritesNothing(): void
    {
        $this->seededWithSevenLanguages();

        [$code] = $this->sync('xx', ['de', 'xx']);
        self::assertSame(Command::FAILURE, $code);
        self::assertSame(['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'], $this->stored()->locales);
    }

    private function seededWithSevenLanguages(): void
    {
        self::bootKernel();
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $existing = $em->find(Settings::class, 1);

        if (null !== $existing) {
            $em->remove($existing);
            $em->flush();
        }
        new SettingsSeeder($em, self::getContainer()->get(SiteRepository::class), 'en', Settings::LOCALES, 'Own Name')->seed();
        $row = $em->find(Settings::class, 1);
        self::assertInstanceOf(Settings::class, $row);
        $row->changeMailBudget(77);
        $em->flush();
        $em->clear();
    }

    private function stored(): Settings
    {
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $em->clear();

        $row = $em->find(Settings::class, 1);
        self::assertInstanceOf(Settings::class, $row);

        return $row;
    }

    /**
     * @param list<string> $locales
     *
     * @return array{int, string}
     */
    private function sync(string $default, array $locales, bool $dryRun = false): array
    {
        $this->stored();
        $output = new BufferedOutput();
        $code = (new SyncSettingsLocalesCommand(new SyncSettingsLocales(self::getContainer()->get(SiteRepository::class)), $default, $locales))($output, $dryRun);

        return [$code, $output->fetch()];
    }
}
