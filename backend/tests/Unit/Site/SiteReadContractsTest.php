<?php

declare(strict_types=1);

namespace App\Tests\Unit\Site;

use App\Core\Shared\Application\MailConfiguration;
use App\Core\Shared\Application\OperatorFooterSnapshot;
use App\Core\Site\Application\GetMailLimits;
use App\Core\Site\Application\GetOperatorMailRouting;
use App\Core\Site\Application\GetSiteBrand;
use App\Core\Site\Application\MailLimits;
use App\Core\Site\Application\MailRoutingReader;
use App\Core\Site\Application\SiteBrand;
use App\Core\Site\Application\SiteRepository;
use App\Core\Site\Domain\Settings;
use App\Tests\Support\CanaryOperator;
use App\Tests\Support\SettingsEdit;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

/** The published Site read contracts (#554): immutable snapshots, no entity or repository in a signature. */
#[Group('critical')]
final class SiteReadContractsTest extends TestCase
{
    public function testTheBrandSnapshotCopiesTheSettingsAndIgnoresLaterChanges(): void
    {
        $settings = $this->settings();
        $brand = (new GetSiteBrand($this->site($settings)))();
        self::assertNotNull($brand);

        self::assertEquals(new SiteBrand('Acme', 'de', ['de', 'en'], '#112233', null, '#aabbcc', 'Europe/Berlin'), $brand);
        SettingsEdit::apply($settings, siteName: 'Changed');
        self::assertSame('Acme', $brand->siteName);
    }

    public function testTheMailLimitsSnapshotCarriesBothBudgets(): void
    {
        $rules = (new GetMailLimits($this->site($this->settings())))();

        self::assertEquals(new MailLimits(22, 33), $rules);
    }

    public function testWithoutSettingsBothAdaptersYieldNull(): void
    {
        $site = $this->site(null);

        self::assertNull((new GetSiteBrand($site))());
        self::assertNull((new GetMailLimits($site))());
    }

    public function testTheMailRoutingContractResolvesTheSnapshotAndYieldsNullWithoutOperator(): void
    {
        $operator = CanaryOperator::create()->operator;
        $site = self::createStub(SiteRepository::class);
        $site->method('operator')->willReturn($operator);
        $reader = new GetOperatorMailRouting($site, new MailConfiguration('smtp://mailer:1025', 'env-from@example.org', '', '', 600));
        self::assertInstanceOf(MailRoutingReader::class, $reader);
        $routing = $reader();

        self::assertNotNull($routing);
        self::assertSame($operator->contactRecipients, $routing->contactRecipients);
        self::assertSame($operator->systemRecipients, $routing->systemRecipients);
        self::assertNull((new GetOperatorMailRouting($this->site(null), new MailConfiguration('smtp://mailer:1025', 'env-from@example.org', '', '', 600)))());
    }

    public function testEverySnapshotRefusesModification(): void
    {
        $brand = (new GetSiteBrand($this->site($this->settings())))();
        $rules = (new GetMailLimits($this->site($this->settings())))();
        $operator = CanaryOperator::create()->operator;
        $site = self::createStub(SiteRepository::class);
        $site->method('operator')->willReturn($operator);
        $routing = (new GetOperatorMailRouting($site, new MailConfiguration('smtp://mailer:1025', 'env-from@example.org', '', '', 600)))();
        $mutations = [
            'brand'   => [$brand, 'siteName'],
            'rules'   => [$rules, 'queueMax'],
            'routing' => [$routing, 'fromAddress'],
            'footer'  => [new OperatorFooterSnapshot(['en' => ['Acme GmbH']], []), 'lines'],
        ];

        foreach ($mutations as $name => [$snapshot, $property]) {
            self::assertNotNull($snapshot, $name);

            try {
                new \ReflectionProperty($snapshot, $property)->setValue($snapshot, 'changed');
                self::fail($name . ' was modified');
            } catch (\Error) {
                self::addToAssertionCount(1);
            }
        }
    }

    public function testNoContractSignatureNamesAnEntityOrTheRepository(): void
    {
        $forbidden = [Settings::class, \App\Core\Site\Domain\Operator::class, SiteRepository::class];

        foreach (['SiteBrandReader', 'MailLimitsReader', 'MailRoutingReader', 'SiteBrand', 'MailLimits'] as $name) {
            $class = new \ReflectionClass('App\\Core\\Site\\Application\\' . $name);

            foreach ($class->getMethods() as $method) {
                $types = array_map(static fn (\ReflectionParameter $p): string => (string) $p->getType(), $method->getParameters());
                $types[] = (string) $method->getReturnType();
                self::assertSame([], array_intersect($forbidden, array_map(static fn (string $t): string => ltrim($t, '?'), $types)), $name);
            }
        }
    }

    private function settings(): Settings
    {
        return new Settings(
            'Acme',
            'de',
            ['de', 'en'],
            'Europe/Berlin',
            '#112233',
            null,
            '#aabbcc',
            null,
            false,
            true,
            30,
            true,
            false,
            90,
            'contact',
            ['casino'],
            11,
            22,
            33,
        );
    }

    private function site(?Settings $settings): SiteRepository
    {
        $site = self::createStub(SiteRepository::class);
        $site->method('settings')->willReturn($settings);

        return $site;
    }
}
