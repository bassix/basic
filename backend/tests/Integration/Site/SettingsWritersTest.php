<?php

declare(strict_types=1);

namespace App\Tests\Integration\Site;

use App\Core\Shared\Application\Rejected;
use App\Core\Site\Application\AdministerSettings;
use App\Core\Site\Domain\Settings;
use App\Tests\Support\SettingsEdit;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Console\Application;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Console\Tester\CommandTester;

/** ARCH-03: every writer of the settings row goes through the validated operations, and an area saves only its own columns. */
#[Group('critical')]
final class SettingsWritersTest extends KernelTestCase
{
    public function testTheSeededRowPassesThePolicyOfEveryOperation(): void
    {
        $kernel = self::bootKernel();
        self::assertSame(0, new CommandTester(new Application($kernel)->find('app:seed'))->execute([]));
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $em->clear();
        $settings = $em->find(Settings::class, 1);
        self::assertInstanceOf(Settings::class, $settings);

        // Re-applying the stored values through each operation refuses nothing and changes no column.
        SettingsEdit::apply($settings, siteName: $settings->siteName, legalTerms: $settings->legalTerms, antispamChallenge: $settings->antispamChallenge, budgetQueueMax: $settings->budgetQueueMax, budgetMailsPerHour: $settings->budgetMailsPerHour);
        $em->getUnitOfWork()->computeChangeSets();
        self::assertSame([], $em->getUnitOfWork()->getEntityChangeSet($settings));
    }

    public function testASaveOfOneAreaChangesOnlyThatAreasColumns(): void
    {
        $kernel = self::bootKernel();
        new CommandTester(new Application($kernel)->find('app:seed'))->execute([]);
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $em->clear();
        $site = self::getContainer()->get(\App\Core\Site\Application\SiteRepository::class);
        $settings = $site->settings();
        self::assertInstanceOf(Settings::class, $settings);
        $unit = $em->getUnitOfWork();

        $settings->changeMailBudget(7);
        $unit->computeChangeSets();
        self::assertSame(['budgetMailsPerHour'], array_keys($unit->getEntityChangeSet($settings)));
        $em->flush();

        $settings->changeContactBudgets(3, 4);
        $unit->computeChangeSets();
        self::assertSame(['budgetIntakePerHour', 'budgetQueueMax'], array_keys($unit->getEntityChangeSet($settings)));
        $em->flush();

        $settings->changeSecurity('contact', ['offer']);
        $unit->computeChangeSets();
        self::assertSame(['antispamChallenge', 'antispamSpamWords'], array_keys($unit->getEntityChangeSet($settings)));
        $em->flush();

        $settings->changeContent(true, false, 10, true, false);
        $unit->computeChangeSets();
        self::assertSame(['legalTerms', 'legalShowTemplateNotice', 'legalRetentionDays'], array_keys($unit->getEntityChangeSet($settings)));
        $site->saveSettings($settings);
        $changed = static fn (): array => $em->getConnection()->fetchFirstColumn('SELECT setting_key FROM module_settings WHERE version > 1 ORDER BY setting_key');
        self::assertSame(['confirmation', 'notifyOperator'], $changed());

        $settings->changeIdentity('Renamed', 'en', ['en'], '#0b5fff', '#b45309', '#4f46e5', 'serif', false);
        $unit->computeChangeSets();
        self::assertEqualsCanonicalizing(['siteName', 'locales', 'themePrimary', 'themeSecondary', 'themeTertiary', 'fontPreset'], array_keys($unit->getEntityChangeSet($settings)));
        $site->saveSettings($settings);
        self::assertSame(['accountHeaderLink', 'confirmation', 'notifyOperator'], $changed());
        self::assertSame(2, (int) $em->getConnection()->fetchOne('SELECT MAX(version) FROM module_settings'));
    }

    public function testTheAdminHandlerRefusesAnInvalidBudgetWithAFieldAndKeepsTheRow(): void
    {
        $kernel = self::bootKernel();
        new CommandTester(new Application($kernel)->find('app:seed'))->execute([]);
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $administer = self::getContainer()->get(AdministerSettings::class);

        try {
            $administer->replace('security', ['antispam' => ['challenge' => 'off', 'spamWords' => [], 'budgets' => ['intakePerHour' => 50, 'queueMax' => -1, 'mailsPerHour' => 25]]]);
            self::fail('A negative queue budget must be refused.');
        } catch (Rejected $rejected) {
            self::assertSame([['field' => 'antispam.budgets.queueMax', 'code' => 'invalid']], $rejected->violations);
        }
        $em->clear();
        self::assertSame(250, $em->find(Settings::class, 1)?->budgetQueueMax);
    }
}
