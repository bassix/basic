<?php

declare(strict_types=1);

namespace App\Tests\Integration\Site;

use App\Core\Comment\Infrastructure\Persistence\RetainedCommentData;
use App\Core\Customers\Infrastructure\Persistence\RetainedCustomerData;
use App\Core\Identity\Infrastructure\Persistence\DoctrineCustomerAccountRecords;
use App\Core\Identity\Infrastructure\Persistence\EraseIdentityData;
use App\Core\Insights\Application\UsagePrivacy;
use App\Core\Insights\Infrastructure\Persistence\FilesystemUsagePrivacy;
use App\Core\Insights\Infrastructure\Persistence\RetainedStatisticsData;
use App\Core\Insights\Infrastructure\SettingsUsagePolicy;
use App\Core\Mail\Application\ForgetMailRecords;
use App\Core\Mail\Infrastructure\Persistence\DoctrineModuleMailRecords;
use App\Core\Newsletter\Infrastructure\Persistence\RetainedNewsletterData;
use App\Core\Newsletter\Infrastructure\Persistence\RetainedNewsletterMailData;
use App\Core\Shared\Application\LegalMarkdown;
use App\Core\Shared\Application\MarkdownComments;
use App\Core\Shared\Application\MarkdownRenderer;
use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Application\ModuleSettings;
use App\Core\Shared\Application\ModuleStates;
use App\Core\Shared\Application\PrivacyOffer;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\SiteLanguages;
use App\Core\Shared\Application\Transaction;
use App\Core\Shared\Infrastructure\Config\ModuleManifest;
use App\Core\Shared\Module\Disclosure;
use App\Core\Shared\Module\ModuleCollection;
use App\Core\Shared\Module\ModuleProvider;
use App\Core\Shared\Module\ModuleRegistry;
use App\Core\Shared\Module\StarterModule;
use App\Core\Site\Application\FirstPartyModulePrivacy;
use App\Core\Site\Application\GetLegalPage;
use App\Core\Site\Application\GetPublicOperator;
use App\Core\Site\Application\GetSite;
use App\Core\Site\Application\LegalContent;
use App\Core\Site\Application\OperatorRules;
use App\Core\Site\Application\Placeholders;
use App\Core\Site\Application\PrivacySectionVisibility;
use App\Core\Site\Application\ReleasedConditionalFields;
use App\Core\Site\Application\SiteRepository;
use App\Core\Site\Domain\Settings;
use App\Core\Site\Infrastructure\Persistence\FilesystemLegalContent;
use App\Tests\Support\CanaryOperator;
use App\Tests\Support\FixedClock;
use Doctrine\DBAL\DriverManager;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\TestWith;
use PHPUnit\Framework\TestCase;
use Psr\Log\LoggerInterface;
use Psr\Log\NullLogger;

/** Local in-memory projections only: no kernel, runtime migrations or mail transport. */
#[Group('critical')]
final class RetainedModuleDisclosureTest extends TestCase
{
    use \App\Tests\Support\StatisticsModules;

    public function testStoredDataKeepsFirstPartyDisclosureAfterFeaturesStopAndPublishedOperatorTextStaysUntouched(): void
    {
        $db = DriverManager::getConnection(['driver' => 'pdo_sqlite', 'memory' => true]);

        foreach (['newsletter_subscriber', 'newsletter_consent', 'newsletter_campaign_recipient', 'post_comment', 'insights_daily'] as $table) {
            $db->executeStatement('CREATE TABLE ' . $table . ' (id INTEGER)');
        }
        $db->executeStatement('CREATE TABLE app_user (profiles TEXT)');
        $db->executeStatement('CREATE TABLE invitation (entry TEXT)');
        $db->executeStatement('CREATE TABLE mail_intent (occasion TEXT)');
        $root = \dirname(__DIR__, 4) . '/content';
        $usage = new FilesystemUsagePrivacy($root . '/insights-privacy.json');
        $files = new FilesystemLegalContent($root, false);
        $records = new DoctrineModuleMailRecords($db, self::createStub(Transaction::class), self::createStub(ForgetMailRecords::class));
        $eraser = new EraseIdentityData($db, static fn (string $id): never => throw new \LogicException('Unexpected customer erasure.'));
        $accounts = new DoctrineCustomerAccountRecords($db, $eraser);
        $privacy = new FirstPartyModulePrivacy($files, $usage, [new RetainedNewsletterData($db), new RetainedCustomerData($accounts), new RetainedCommentData($db), new RetainedStatisticsData($db), new RetainedNewsletterMailData($records)]);

        foreach (['newsletter', 'customers', 'comments', 'statistics'] as $module) {
            self::assertFalse($privacy->hasStoredData($module));
            $privacy->requireDisclosure($module);
        }

        // Consent and delivery history independently retain disclosure after the subscriber has gone.
        foreach (['newsletter_subscriber', 'newsletter_consent', 'newsletter_campaign_recipient'] as $table) {
            $db->insert($table, ['id' => 1]);
            self::assertTrue($privacy->hasStoredData('newsletter'), $table);
            $db->executeStatement('DELETE FROM ' . $table);
        }
        $db->insert('mail_intent', ['occasion' => 'newsletter']);
        $db->insert('invitation', ['entry' => 'account']);
        $db->insert('post_comment', ['id' => 1]);
        $db->insert('insights_daily', ['id' => 1]);
        $settings = new Settings('Site', 'en', Settings::LOCALES, 'UTC');
        $settings->changeUsage(false, 125, true);
        $preferences = self::createStub(ModuleSettings::class);
        $preferences->method('read')->willReturnMap([['statistics', $settings->preferences()['statistics']]]);
        $site = self::createStub(SiteRepository::class);
        $site->method('settings')->willReturn($settings);
        $site->method('operator')->willReturn(CanaryOperator::create()->operator);
        $released = new ReleasedConditionalFields(OperatorRules::fromFile(__DIR__ . '/../../../config/operator-rules.yaml'));
        $operator = new GetPublicOperator($site, $released);
        $placeholders = new Placeholders($operator, new GetSite($site), $released, new FixedClock(), new NullLogger());
        $renderer = self::createStub(MarkdownRenderer::class);
        $renderer->method('toSafeHtml')->willReturnArgument(0);
        $markdown = new LegalMarkdown($renderer, self::createStub(MarkdownComments::class));
        $newsletter = self::createStub(PrivacyOffer::class);
        $newsletter->method('offered')->willReturnMap([['newsletter', false]]);
        $render = new GetLegalPage($files, $placeholders, $markdown, $site, new PrivacySectionVisibility([$newsletter], privacy: $privacy), $operator, usage: new SettingsUsagePolicy($preferences, self::statisticsModules(false), self::siteSetup()), privacy: $usage);
        $text = $render('en', 'privacy');
        self::assertNotNull($text);

        foreach (['Newsletter', 'Customer account', 'Comments', 'Global Privacy Control', '125'] as $disclosure) {
            self::assertStringContainsString($disclosure, $text['bodyHtml']);
        }
        $published = self::createStub(LegalContent::class);
        $published->method('find')->willReturn(['markdown' => '# Operator policy' . "\n\n" . 'Published own text.', 'template' => false, 'updatedAt' => new \DateTimeImmutable('2031-01-01')]);
        $published->method('labels')->willReturn(['empty' => '', 'legalForm' => []]);
        $custom = new GetLegalPage($published, $placeholders, $markdown, $site, new PrivacySectionVisibility([$newsletter], privacy: $privacy), $operator, usage: new SettingsUsagePolicy($preferences, self::statisticsModules(false), self::siteSetup()), privacy: $usage);
        $customPage = $custom('en', 'privacy');
        self::assertNotNull($customPage);
        self::assertSame('# Operator policy' . "\n\n" . 'Published own text.', $customPage['bodyHtml']);
        $db->executeStatement('DELETE FROM mail_intent');
        $db->executeStatement('DELETE FROM invitation');
        $db->executeStatement('DELETE FROM post_comment');
        $db->executeStatement('DELETE FROM insights_daily');
        $empty = $render('en', 'privacy');
        self::assertNotNull($empty);

        foreach (['Newsletter', 'Customer account', 'Comments', 'Global Privacy Control'] as $disclosure) {
            self::assertStringNotContainsString($disclosure, $empty['bodyHtml']);
        }
        $db->close();
    }

    #[TestWith([null])]
    #[TestWith([Disclosure::Section])]
    public function testPersonalDataWithoutADeclaredSectionCannotBeActivated(?Disclosure $disclosure): void
    {
        $definitions = ModuleManifest::load(__DIR__ . '/../../../config/modules.yaml', __FILE__ . '.absent');
        $provider = self::createStub(ModuleProvider::class);
        $provider->method('module')->willReturn(new StarterModule(
            'Newsletter',
            'optional',
            [],
            [],
            [],
            privacy: $disclosure,
            probes: [RetainedNewsletterData::class],
            id: 'newsletter',
        ));
        $states = self::createMock(ModuleStates::class);
        $states->expects(self::never())->method('save');
        $logger = self::createMock(LoggerInterface::class);
        $logger->expects(self::never())->method('info');
        $root = \dirname(__DIR__, 4) . '/content';
        $privacy = new FirstPartyModulePrivacy(new FilesystemLegalContent($root, false), new FilesystemUsagePrivacy($root . '/insights-privacy.json'), []);
        $gate = new ModuleGate($definitions, $states, $logger, privacy: $privacy);
        ModuleRegistry::initialize(new ModuleCollection([$provider]));

        try {
            $this->expectExceptionObject(new Rejected(Rejection::ModuleDisclosureRequired));
            $gate->change('newsletter', true);
        } finally {
            ModuleRegistry::initialize(ModuleCollection::standalone());
        }
    }

    public function testAbsentFirstPartyDisclosureFailsClosed(): void
    {
        $missing = self::createStub(LegalContent::class);
        $missing->method('find')->willReturn(null);
        $usage = new FilesystemUsagePrivacy(\dirname(__DIR__, 4) . '/content/insights-privacy.json');
        $privacy = new FirstPartyModulePrivacy($missing, $usage, []);
        $privacy->requireDisclosure('project_services');
        $this->expectExceptionObject(new Rejected(Rejection::ModuleDisclosureRequired));
        $privacy->requireDisclosure('newsletter');
    }

    public function testMissingStatisticsProposalPreventsActivation(): void
    {
        $root = \dirname(__DIR__, 4) . '/content';
        $privacy = new FirstPartyModulePrivacy(new FilesystemLegalContent($root, false), new FilesystemUsagePrivacy(__FILE__ . '.absent'), []);
        $this->expectExceptionObject(new Rejected(Rejection::ModuleDisclosureRequired));
        $privacy->requireDisclosure('statistics');
    }

    #[TestWith(['newsletter', false])]
    #[TestWith(['newsletter', true])]
    #[TestWith(['statistics', false])]
    #[TestWith(['statistics', true])]
    public function testMissingDisclosureOnlyBlocksAnOfferedLocale(string $module, bool $offered): void
    {
        $files = self::createMock(LegalContent::class);
        $files->expects(self::exactly($offered ? 2 : 1))->method('find')->willReturnCallback(static fn (string $locale): ?array => 'en' === $locale || 'statistics' === $module
            ? ['markdown' => '<!-- section:newsletter -->Newsletter<!-- /section:newsletter -->', 'template' => true, 'updatedAt' => new \DateTimeImmutable('2031-01-01')]
            : null);
        $usage = self::createStub(UsagePrivacy::class);
        $usage->method('templates')->willReturn(['en' => 'Statistics disclosure']);
        $privacy = new FirstPartyModulePrivacy($files, $usage, [], new SiteLanguages($offered ? ['en', 'de'] : ['en']));

        if ($offered) {
            $this->expectExceptionObject(new Rejected(Rejection::ModuleDisclosureRequired));
        }
        $privacy->requireDisclosure($module);
    }

    #[TestWith([''])]
    #[TestWith(['<!-- section:newsletter -->   <!-- /section:newsletter -->'])]
    public function testEmptyDisclosureInAnOfferedLocalePreventsActivation(string $markdown): void
    {
        $files = self::createStub(LegalContent::class);
        $files->method('find')->willReturn(['markdown' => $markdown, 'template' => true, 'updatedAt' => new \DateTimeImmutable('2031-01-01')]);
        $usage = self::createStub(UsagePrivacy::class);
        $privacy = new FirstPartyModulePrivacy($files, $usage, [], new SiteLanguages(['de']));
        $this->expectExceptionObject(new Rejected(Rejection::ModuleDisclosureRequired));
        $privacy->requireDisclosure('newsletter');
    }
}
