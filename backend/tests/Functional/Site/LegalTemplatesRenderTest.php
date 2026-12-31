<?php

declare(strict_types=1);

namespace App\Tests\Functional\Site;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Insights\Infrastructure\Persistence\FilesystemUsagePrivacy;
use App\Core\Insights\Infrastructure\SettingsUsagePolicy;
use App\Core\Newsletter\Infrastructure\Persistence\RetainedNewsletterData;
use App\Core\Shared\Application\LegalMarkdown;
use App\Core\Shared\Application\MarkdownRenderer;
use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Application\ModulePrivacy;
use App\Core\Shared\Application\ModuleSettings;
use App\Core\Shared\Application\ModuleStates;
use App\Core\Shared\Application\PrivacyOffer;
use App\Core\Shared\Application\SiteSetup;
use App\Core\Shared\Infrastructure\Config\ModuleManifest;
use App\Core\Shared\Infrastructure\Markdown\CommonMarkComments;
use App\Core\Site\Application\AdministerSettings;
use App\Core\Site\Application\ContactKind;
use App\Core\Site\Application\FirstPartyModulePrivacy;
use App\Core\Site\Application\GetLegalPage;
use App\Core\Site\Application\GetPublicOperator;
use App\Core\Site\Application\Placeholders;
use App\Core\Site\Application\PrivacySectionVisibility;
use App\Core\Site\Application\SiteRepository;
use App\Core\Site\Domain\Operator;
use App\Core\Site\Domain\Settings;
use App\Core\Site\Infrastructure\Persistence\FilesystemLegalContent;
use App\Core\Site\Infrastructure\Persistence\OperatorSeeder;
use App\Tests\Support\CanaryOperator;
use App\Tests\Support\OperatorEdit;
use App\Tests\Support\RepositoryContentKernel;
use Doctrine\DBAL\DriverManager;
use Doctrine\ORM\EntityManagerInterface;
use Monolog\Handler\TestHandler;
use Monolog\Level;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\TestWith;
use Psr\Log\NullLogger;
use Symfony\Component\HttpKernel\KernelInterface;

/**
 * Renders the twenty-one starter templates (R-23-03) from the real `content/legal/` directory through the real endpoint,
 * with an operator that has every public field and all four contacts: the log must stay free of warnings.
 */
final class LegalTemplatesRenderTest extends ApiTestCase
{
    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    #[TestWith([false])]
    #[TestWith([true])]
    public function testPrivacyMatchesTheOriginalSectionComposition(bool $demo): void
    {
        self::createClient();
        $container = self::getContainer();
        $em = $container->get(EntityManagerInterface::class);

        if ($demo) {
            $container->get(OperatorSeeder::class)->seed();
        } else {
            $em->persist(CanaryOperator::create()->operator);
        }
        $settings = new Settings('Basic', 'en', Settings::LOCALES, 'Europe/Berlin');
        $em->persist($settings);
        $em->flush();

        $root = \dirname(__DIR__, 4) . '/content';
        $files = new FilesystemLegalContent($root, false);
        $usage = new FilesystemUsagePrivacy($root . '/insights-privacy.json');
        $db = DriverManager::getConnection(['driver' => 'pdo_sqlite', 'memory' => true]);
        $db->executeStatement('CREATE TABLE newsletter_subscriber (id INTEGER)');
        $db->insert('newsletter_subscriber', ['id' => 1]);
        $privacy = new FirstPartyModulePrivacy($files, $usage, [new RetainedNewsletterData($db)]);
        $definitions = ModuleManifest::load(__DIR__ . '/../../../config/modules.yaml', __FILE__ . '.absent', available: 'comments');
        $site = $container->get(SiteRepository::class);

        foreach (['all-on', 'newsletter', 'customers', 'comments', 'statistics', 'newsletter-empty', 'customers-retained', 'comments-retained'] as $scenario) {
            $off = explode('-', $scenario)[0];
            $data = $privacy;

            if ('newsletter-empty' === $scenario || str_ends_with($scenario, '-retained')) {
                $data = self::createStub(ModulePrivacy::class);
                $data->method('hasStoredData')->willReturnCallback(static fn (string $id): bool => $scenario === $id . '-retained');
            }
            $states = self::createStub(ModuleStates::class);
            $states->method('active')->willReturnCallback(static fn (string $id): bool => $id !== $off);
            $gate = new ModuleGate($definitions, $states, new NullLogger());
            $offer = self::createStub(PrivacyOffer::class);
            $offer->method('offered')->willReturnMap([['newsletter', 'newsletter' !== $off]]);
            $render = new GetLegalPage(
                $files,
                $container->get(Placeholders::class),
                new LegalMarkdown($container->get(MarkdownRenderer::class), new CommonMarkComments()),
                $site,
                new PrivacySectionVisibility([$offer], $gate, $data),
                $container->get(GetPublicOperator::class),
                usage: new SettingsUsagePolicy($container->get(ModuleSettings::class), $gate, $container->get(SiteSetup::class)),
                privacy: $usage,
            );

            foreach (Settings::LOCALES as $locale) {
                $source = $files->find($locale, 'privacy');
                self::assertNotNull($source);
                // Independent pre-2430 reference. Only the empty Newsletter case lacks a subscriber while off.
                $original = 'statistics' === $off ? $source['markdown'] : $usage->apply($source['markdown'], $locale, 400, true);
                $original = preg_replace_callback(
                    '~<!-- section:(newsletter|customers|comments) -->(.*?)<!-- /section:\1 -->~s',
                    static fn (array $match): string => $match[1] !== $off || 'newsletter' === $scenario || str_ends_with($scenario, '-retained') ? $match[2] : '',
                    $original,
                    count: $count,
                );
                self::assertSame(3, $count);
                self::assertNotNull($original);
                $expected = $render->render($locale, 'privacy', $original, $source['updatedAt']);
                self::assertNotNull($expected);
                self::assertSame($expected, [...$render($locale, 'privacy') ?? [], 'damagedComment' => false], $locale . '/' . $scenario);
            }
        }
        $db->close();
    }

    public function testBothPrivacySectionsFollowTheirOwnSwitchInEveryStarterLanguage(): void
    {
        $client = self::createClient();
        $client->disableReboot();
        $client->setDefaultOptions(['headers' => ['Accept' => 'application/json']]);
        self::getContainer()->get(OperatorSeeder::class)->seed();
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $settings = new Settings('Site', 'en', Settings::LOCALES, 'Europe/Berlin');
        $em->persist($settings);
        $em->flush();
        $administer = self::getContainer()->get(AdministerSettings::class);
        $content = $administer->read('content');
        self::assertIsArray($content);
        self::assertFalse($content['cookieNotice']['customPrivacy']);
        $security = $administer->read('security');
        self::assertIsArray($security);
        self::assertFalse($security['usagePrivacy']['ownText']);

        foreach ([[false, false], [true, false], [true, true], [false, true], [false, false]] as [$notice, $usage]) {
            $settings = self::getContainer()->get(SiteRepository::class)->settings();
            self::assertInstanceOf(Settings::class, $settings);
            $settings->changeCookieNotice($notice, []);
            $settings->changeUsagePreferences(125, true);
            self::getContainer()->get(ModuleStates::class)->save('statistics', $usage);
            self::getContainer()->get(SiteRepository::class)->saveSettings($settings);

            foreach (Settings::LOCALES as $locale) {
                $html = $client->request('GET', '/api/legal/' . $locale . '/privacy')->toArray()['bodyHtml'];
                self::assertSame($notice ? 1 : 0, substr_count($html, '<code>bx_consent</code>'), $locale);
                self::assertSame($usage, str_contains($html, 'Global Privacy Control'), $locale);
                self::assertStringContainsString('<code>bx_lang</code>', $html);
                self::assertStringContainsString('<code>bx_admin_lang</code>', $html);

                foreach (['__Host-bx_remember', 'bx_session', '__Host-bx_customer', '__Host-bx_customer_remember', 'bx_listing_view', 'bx_admin_list_page_size:*'] as $key) {
                    self::assertStringContainsString('<code>' . $key . '</code>', $html, $locale);
                }
                self::assertStringNotContainsString('<!--', $html);
                self::assertDoesNotMatchRegularExpression('/<\/table>\s*<p>\|/s', $html);
                self::assertMatchesRegularExpression('/<code>bx_lang<\/code>(?:(?!<\/table>).)*<code>bx_listing_view<\/code>/s', $html, $locale);
            }
        }
    }

    public function testEqualPublicNumbersHaveOneMaskedRowBeforeSsrIncludingDraftPreview(): void
    {
        self::createClient();
        $operator = CanaryOperator::create()->operator;
        OperatorEdit::plant($operator, 'countryCode', 'DE');
        OperatorEdit::plant($operator, 'mobile', "+49\u{00A0}(0)151\u{202F}5550199");
        OperatorEdit::plant($operator, 'whatsapp', "0151\u{2003}5550199");
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $em->persist($operator);
        $em->persist(new Settings('Site', 'en', Settings::LOCALES, 'Europe/Berlin'));
        $em->flush();
        $render = self::getContainer()->get(GetLegalPage::class);
        $markdown = "# Contact\n\n| Channel | Value |\n|---|---|\n"
            . "| Handy (Notfälle) | {{operator.public.mobile}} |\n| WhatsApp | {{operator.public.whatsapp}} |";

        foreach ([null, $operator] as $draft) {
            $page = $render->render('de', 'legal-notice', $markdown, new \DateTimeImmutable(), $draft);
            self::assertNotNull($page);
            $html = $page['bodyHtml'];
            self::assertSame(1, substr_count($html, '<td>Handy (Notfälle)</td>'));
            self::assertStringContainsString('data-kind="mobile" data-whatsapp="true"', $html);
            self::assertStringNotContainsString('data-kind="whatsapp"', $html);
            self::assertDoesNotMatchRegularExpression('/5550199|mailto:|tel:|wa\.me|data-parts/', $html);
        }

        // The real starter templates use the same path in each language.
        foreach (Settings::LOCALES as $locale) {
            $page = $render($locale, 'legal-notice');
            self::assertNotNull($page);
            self::assertStringContainsString('data-whatsapp="true"', $page['bodyHtml']);
            self::assertStringNotContainsString('data-kind="whatsapp"', $page['bodyHtml']);
            self::assertStringNotContainsString('5550199', $page['bodyHtml']);
        }
    }

    /** @return iterable<string, array{string, string}> */
    public static function templates(): iterable
    {
        foreach (Settings::LOCALES as $locale) {
            foreach (['legal-notice', 'privacy', 'terms'] as $slug) {
                yield $locale . '/' . $slug => [$locale, $slug];
            }
        }
    }

    #[DataProvider('templates')]
    public function testTemplateRendersInItsLanguageWithoutWarnings(string $locale, string $slug): void
    {
        $client = self::createClient();
        $canary = CanaryOperator::create();
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $em->persist($canary->operator);
        $em->persist(new Settings('Basic Demo', 'en', Settings::LOCALES, 'Europe/Berlin', legalTerms: true));
        $em->flush();
        $handler = self::getContainer()->get('monolog.handler.main');
        self::assertInstanceOf(TestHandler::class, $handler);
        $handler->clear();

        $response = $client->request('GET', '/api/legal/' . $locale . '/' . $slug, ['headers' => ['Accept' => 'application/json']]);
        $page = $response->toArray();
        $html = $page['bodyHtml'];

        self::assertResponseStatusCodeSame(200);
        self::assertSame($locale, $page['locale'], 'No silent fallback to English.');
        self::assertNotSame('', trim($page['title']));
        self::assertNotSame($slug, $page['title'], 'The first heading must become the title.');
        self::assertStringContainsString($canary->operator->legalName, $html);

        foreach (['<h1>', '{{', '}}', '<!--', '&lt;!--', '@', '<script'] as $forbidden) {
            self::assertStringNotContainsString($forbidden, $html, $forbidden);
        }

        foreach ('terms' === $slug ? ['email', 'phone'] : ['email', 'phone', 'mobile', 'whatsapp'] as $kind) {
            self::assertStringContainsString('<span class="bx-contact" data-kind="' . $kind . '">', $html);
        }

        $warnings = array_filter($handler->getRecords(), static fn (\Monolog\LogRecord $record): bool => $record->level->value >= Level::Warning->value);
        self::assertSame([], array_map(static fn (\Monolog\LogRecord $record): string => $record->message . ' ' . json_encode($record->context), array_values($warnings)));
    }

    #[DataProvider('templates')]
    public function testRealDemoSeedFillsTheLegalTablesAndKeepsContactsMasked(string $locale, string $slug): void
    {
        $client = self::createClient();
        self::getContainer()->get(OperatorSeeder::class)->seed();
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $operator = $em->find(Operator::class, 1);
        self::assertInstanceOf(Operator::class, $operator);
        $em->persist(new Settings('Basic Demo', 'en', Settings::LOCALES, 'Europe/Berlin', legalTerms: true));
        $em->flush();

        $html = $client->request('GET', '/api/legal/' . $locale . '/' . $slug, ['headers' => ['Accept' => 'application/json']])->toArray()['bodyHtml'];
        self::assertResponseStatusCodeSame(200);
        self::assertDoesNotMatchRegularExpression('/<td>\\s*<\\/td>/u', $html, 'The real demo must not contain empty model-backed table cells.');
        $fields = 'legal-notice' === $slug
            ? ['legalName', 'tradeName', 'registerCourt', 'registerNumber', 'vatId', 'economicId', 'supervisoryAuthority', 'professionalInfo', 'responsibleAddress']
            : ('terms' === $slug ? ['legalName', 'tradeName'] : ['legalName', 'hostingProvider', 'hostingCountry', 'dpoName']);

        foreach ($fields as $field) {
            self::assertIsString($operator->{$field}, $field);
            self::assertNotSame('', $operator->{$field}, $field);
            // the country is shown by its name in the language of the page (#276)
            self::assertStringContainsString('hostingCountry' === $field ? (string) \Locale::getDisplayRegion('und-' . $operator->{$field}, $locale) : $operator->{$field}, $html, $field);
        }

        if ('legal-notice' === $slug) {
            self::assertStringContainsString($operator->owner['name'], $html);
        }

        foreach ([ContactKind::Email, ContactKind::Phone, ContactKind::Mobile, ContactKind::Whatsapp] as $kind) {
            if ('terms' === $slug && !\in_array($kind, [ContactKind::Email, ContactKind::Phone], true)) {
                continue;
            }
            $value = $kind->valueOf($operator);
            self::assertNotNull($value, $kind->value);
            self::assertNotSame('', $value, $kind->value);
            self::assertStringContainsString('<span class="bx-contact" data-kind="' . $kind->value . '">', $html);
            self::assertStringNotContainsString($value, $html, 'Contact values must remain browser-decoded.');
        }
    }

    /** @return iterable<string, array{string, string}> */
    public static function countries(): iterable
    {
        foreach (['de' => 'Deutschland', 'en' => 'Germany', 'pl' => 'Niemcy', 'fr' => 'Allemagne', 'es' => 'Alemania', 'nl' => 'Duitsland', 'it' => 'Germania'] as $locale => $country) {
            yield $locale => [$locale, $country];
        }
    }

    #[DataProvider('countries')]
    public function testLegalNoticeShowsTheLabelsAndLeavesOutEmptyRowsAndTables(string $locale, string $country): void
    {
        $client = self::createClient();
        $canary = CanaryOperator::create();
        OperatorEdit::apply($canary->operator, region: null, mobile: null, whatsapp: null);
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $em->persist($canary->operator);
        $em->persist(new Settings('Basic Demo', 'en', Settings::LOCALES, 'Europe/Berlin', legalTerms: true));
        $em->flush();

        $page = $client->request('GET', '/api/legal/' . $locale . '/legal-notice', ['headers' => ['Accept' => 'application/json']])->toArray();
        preg_match_all('#<t[dh]>(.*?)</t[dh]>#s', $page['bodyHtml'], $found);
        $cells = array_map(static fn (string $cell): string => trim(strip_tags($cell)), $found[1]);

        self::assertContains('GmbH', $cells, 'The legal form is shown by name.');
        self::assertContains($country, $cells, 'The country is shown by name in the language of the page.');
        self::assertNotContains('gmbh', $cells);
        self::assertNotContains('DE', $cells);
        self::assertStringNotContainsString('data-kind="mobile"', $page['bodyHtml'], 'The row of an empty contact is left out.');
        self::assertStringNotContainsString('data-kind="whatsapp"', $page['bodyHtml']);
        self::assertStringContainsString('data-kind="email"', $page['bodyHtml'], 'A row with a value stays.');
        self::assertSame(substr_count($page['bodyHtml'], '<tr>'), substr_count($page['bodyHtml'], '</tr>'));
        self::assertDoesNotMatchRegularExpression('/<td>\s*<\/td>/u', $page['bodyHtml']);
    }

    /** @param array<mixed> $options */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new RepositoryContentKernel('test', false, starterTemplates: true);
    }
}
