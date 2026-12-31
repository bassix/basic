<?php

declare(strict_types=1);

namespace App\Tests\Functional\Site;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Content\Application\BaseContentSeed;
use App\Core\Shared\Application\ModuleStates;
use App\Core\Site\Application\ReservedPaths;
use App\Core\Site\Application\SiteRepository;
use App\Core\Site\Application\StructureEntries;
use App\Core\Site\Infrastructure\Persistence\NavigationSeeder;
use App\Core\Site\Infrastructure\Persistence\OperatorSeeder;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\ContentV4Kernel;
use Doctrine\DBAL\Connection;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\DataProvider;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Component\Uid\Uuid;

final class SystemSitemapTest extends ApiTestCase
{
    private const array LANGUAGES = ['de', 'en', 'fr', 'es', 'it', 'nl', 'pl'];
    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    /** @return iterable<string, array{bool, bool, bool}> */
    public static function installations(): iterable
    {
        yield 'v3 without navigation' => [false, false, false];

        yield 'v3 with Home link' => [false, true, true];

        yield 'v4 with Home link' => [true, false, true];

        yield 'v4 seeded Pages' => [true, true, false];
    }

    #[DataProvider('installations')]
    public function testOnlyPublicAddressesAndTheirEnabledAlternates(bool $v4, bool $seven, bool $link): void
    {
        $languages = $seven ? self::LANGUAGES : ['de'];
        $_SERVER['APP_LOCALES'] = json_encode($languages, JSON_THROW_ON_ERROR);

        try {
            $client = self::createClient(['v4' => $v4]);
            $client->disableReboot();
            $c = self::getContainer();
            new SettingsSeeder($c->get(EntityManagerInterface::class), $c->get(SiteRepository::class), $languages[0], $languages)->seed();
            $c->get(OperatorSeeder::class)->seed();
            $contact = $v4 !== $link;
            $c->get(ModuleStates::class)->save('contact', $contact);
            $site = $c->get(SiteRepository::class);
            $settings = $site->settings();
            self::assertNotNull($settings);
            $settings->changeContent($seven, true, 365, false, true);
            $site->saveSettings($settings);

            if ($v4 || $link) {
                $c->get(NavigationSeeder::class)->seed();
            }

            if ($link) {
                $this->addNavigationLinks();
            }

            $expected = $this->expectedEntries($languages, $v4 || $link, $contact, $seven);
            $topics = $c->get(ReservedPaths::class);
            $groups = [];

            foreach ($languages as $locale) {
                foreach ($topics->topicsForLocale($locale) as $index => $slug) {
                    $groups[$index][] = $slug;
                }
            }
            self::assertCount(5, $groups);
            $withTopics = $expected + $this->alternateEntries($languages, $groups);
            self::assertArrayHasKey('http://localhost/de/ueber/module', $withTopics);
            self::assertEquals($withTopics, $this->entries($client->request('GET', '/sitemap.xml')->getContent()));

            if ($v4 && $seven) {
                $c->get(Connection::class)->update('page_language_state', ['state' => 'draft'], ['page_id' => BaseContentSeed::HOME, 'locale' => 'de']);
                $xml = $client->request('GET', '/sitemap.xml')->getContent();
                self::assertStringNotContainsString('http://localhost/de<', $xml);
                self::assertStringNotContainsString('http://localhost/de"', $xml);

                // A builtin can serve the missing language, alongside the six published Page owners.
                $this->addNavigationLinks();
                self::assertEquals($expected, $this->entries($client->request('GET', '/sitemap.xml')->getContent()));
            }
        } finally {
            unset($_SERVER['APP_LOCALES']);
        }
    }

    public function testLegalPagesRequireAnOperatorEvenWhenTermsAreEnabled(): void
    {
        $entries = $this->withoutOperator();
        self::assertArrayNotHasKey('http://localhost/en/legal-notice', $entries);
        self::assertArrayNotHasKey('http://localhost/en/privacy', $entries);
        self::assertArrayNotHasKey('http://localhost/en/terms', $entries);
    }

    public function testActiveContactWorksWithoutAnOperator(): void
    {
        self::assertArrayHasKey('http://localhost/en/contact', $this->withoutOperator());
    }

    /** @param array<array-key, mixed> $options */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return true === ($options['v4'] ?? false) ? new ContentV4Kernel('test', true) : parent::createKernel($options);
    }

    /** @return array<string, array<string, string>> */
    private function withoutOperator(): array
    {
        $client = self::createClient();
        $c = self::getContainer();
        $c->get(SettingsSeeder::class)->seed();
        $c->get(ModuleStates::class)->save('contact', true);
        $site = $c->get(SiteRepository::class);
        self::assertNull($site->operator());
        $settings = $site->settings();
        self::assertNotNull($settings);
        $settings->changeContent(true, true, 365, false, true);
        $site->saveSettings($settings);

        return $this->entries($client->request('GET', '/sitemap.xml')->getContent());
    }

    private function addNavigationLinks(): void
    {
        $structure = self::getContainer()->get(StructureEntries::class);
        $structure->run('nav:main', static function () use ($structure): void {
            foreach (['home', 'konto', 'konto/passwort-zuruecksetzen', 'mein-konto', 'mein-konto/passwort-zuruecksetzen', 'kontakt/danke'] as $path) {
                $structure->createBuiltin('nav:main', Uuid::v7()->toRfc4122(), ['de' => $path], $path);
            }
        });
    }

    /**
     * @param list<string> $languages
     *
     * @return array<string, array<string, string>>
     */
    private function expectedEntries(array $languages, bool $blog, bool $contact, bool $terms): array
    {
        $groups = [
            array_fill(0, 7, ''),
            ['impressum', 'legal-notice', 'mentions-legales', 'aviso-legal', 'note-legali', 'juridische-informatie', 'nota-prawna'],
            ['datenschutz', 'privacy', 'confidentialite', 'privacidad', 'informativa-privacy', 'privacyverklaring', 'polityka-prywatnosci'],
        ];

        if ($blog) {
            $groups[] = array_fill(0, 7, 'blog');
        }

        if ($contact) {
            $groups[] = ['kontakt', 'contact', 'contact', 'contacto', 'contatti', 'contact', 'kontakt'];
        }

        if ($terms) {
            $groups[] = ['agb', 'terms', 'conditions-generales', 'condiciones', 'termini-e-condizioni', 'algemene-voorwaarden', 'regulamin'];
        }

        return $this->alternateEntries($languages, $groups);
    }

    /**
     * @param list<string>             $languages
     * @param array<int, list<string>> $groups
     *
     * @return array<string, array<string, string>>
     */
    private function alternateEntries(array $languages, array $groups): array
    {
        $expected = [];

        foreach ($groups as $segments) {
            $links = [];

            foreach ($languages as $i => $locale) {
                $links[$locale] = rtrim('http://localhost/' . $locale . '/' . $segments[$i], '/');
            }

            self::assertArrayHasKey('de', $links);

            foreach ($links as $url) {
                $expected[$url] = $links + ['x-default' => $links['en'] ?? $links['de']];
            }
        }

        return $expected;
    }

    /** @return array<string, array<string, string>> */
    private function entries(string $xml): array
    {
        $document = new \DOMDocument();
        self::assertTrue($document->loadXML($xml, LIBXML_NONET));
        $actual = [];

        foreach ($document->getElementsByTagName('url') as $entry) {
            $url = $entry->getElementsByTagName('loc')->item(0)?->textContent;
            self::assertNotNull($url);
            self::assertArrayNotHasKey($url, $actual);
            $actual[$url] = [];

            foreach ($entry->getElementsByTagNameNS('http://www.w3.org/1999/xhtml', 'link') as $alternate) {
                $language = $alternate->getAttribute('hreflang');
                self::assertArrayNotHasKey($language, $actual[$url]);
                $actual[$url][$language] = $alternate->getAttribute('href');
            }
        }

        return $actual;
    }
}
