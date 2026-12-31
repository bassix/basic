<?php

declare(strict_types=1);

namespace App\Tests\Integration\Fixtures;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Content\Application\ContentModel;
use App\Core\Content\Application\DevelopmentPages;
use App\Core\Content\Application\HomeAddresses;
use App\Core\Content\Application\TrustedPageWriter;
use App\Core\Content\Infrastructure\Persistence\PublishedHomeAddresses;
use App\Core\Content\Infrastructure\Persistence\PublishedTypes;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\SiteLanguages;
use App\Core\Shared\Application\Trees;
use App\Core\Site\Application\NavigationStore;
use App\Core\Site\Application\ReadNavigation;
use App\Core\Site\Domain\NavigationEntry;
use App\Tests\Support\ContentV4Kernel;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Types\Types;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Component\Uid\Uuid;

#[Group('content-v4')]
final class V4HomeAddressesTest extends ApiTestCase
{
    #[\Override] protected static ?bool $alwaysBootKernel = true;

    protected function tearDown(): void
    {
        parent::tearDown();
        self::getClient(null);
        new \ReflectionMethod(ApiTestCase::class, 'getHttpClient')->invoke(null, null);
        gc_collect_cycles();
        gc_mem_caches();
    }

    public function testPublicPagePrecedenceAndBuiltinLabelsAreIndependentOfMenuVisibility(): void
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();
        $c = self::getContainer();
        $c->get(DevelopmentPages::class)->load();
        $db = $c->get(Connection::class);
        $home = (string) $db->fetchOne("SELECT page_id FROM page_path WHERE locale = 'en' AND path = '' AND current = TRUE");
        $db->update('page_language_state', ['state' => 'draft'], ['page_id' => $home]);
        $reader = $c->get(HomeAddresses::class);
        self::assertSame([], $reader->resolve());
        $siteWithoutHome = $client->request('GET', '/api/site')->toArray();
        self::assertSame('/en', $siteWithoutHome['home']['paths']['en']);
        self::assertSame(404, $client->request('GET', '/api/pages/en')->getStatusCode());
        self::assertNotContains('/en', array_column($client->request('GET', '/api/sitemap')->toArray()['items'], 'path'));

        // A custom root, outside main and footer, participates in exactly the same rule.
        $root = 'nav:custom:home-test';
        $id = Uuid::v7()->toRfc4122();
        $trees = $c->get(Trees::class);
        $trees->run($root, function () use ($trees, $root, $id, $c): void {
            $trees->insertChild($root, $id);
            $c->get(NavigationStore::class)->save(new NavigationEntry($id, ['en' => 'Builtin home', 'de' => 'Startseite'], 'page', 'home'));
        });
        $navigation = $c->get(ReadNavigation::class);
        self::assertSame(['en' => 'builtin', 'de' => 'builtin'], $reader->resolve());
        $site = $client->request('GET', '/api/site')->toArray();
        self::assertArrayNotHasKey('en', $site['home']['paths']);
        self::assertArrayNotHasKey('de', $site['home']['paths']);
        self::assertSame('/fr', $site['home']['paths']['fr'], 'Only languages with a label get the builtin home.');
        self::assertSame(404, $client->request('GET', '/api/pages/en')->getStatusCode());
        self::assertCount(1, $navigation->publicView($root)['items']);
        $map = $client->request('GET', '/api/sitemap')->toArray()['items'];
        self::assertCount(1, array_filter($map, static fn (array $entry): bool => '/en' === $entry['path']));
        self::assertNotContains('/fr', array_column($map, 'path'));

        $c->get(NavigationStore::class)->save(new NavigationEntry($id, ['en' => 'Builtin home', 'de' => 'Startseite'], 'page', ''));
        self::assertSame(['en' => 'builtin', 'de' => 'builtin'], $reader->resolve());
        self::assertCount(1, $navigation->publicView($root)['items']);

        $c->get(NavigationStore::class)->save(new NavigationEntry($id, ['en' => 'Builtin home', 'de' => 'Startseite'], 'page', 'home', false));
        self::assertSame([], $navigation->publicView($root)['items']);
        self::assertSame(['en' => 'builtin', 'de' => 'builtin'], $reader->resolve());
        $siteWithHiddenBuiltin = $client->request('GET', '/api/site')->toArray();
        self::assertSame($site, $siteWithHiddenBuiltin);
        self::assertSame($map, $client->request('GET', '/api/sitemap')->toArray()['items']);

        $c->get(NavigationStore::class)->save(new NavigationEntry($id, ['en' => 'Builtin home', 'de' => 'Startseite'], 'page', 'home'));
        $c->get(TrustedPageWriter::class)->language($home, 'en');
        self::assertSame(['en' => 'page', 'de' => 'builtin'], $reader->resolve());
        $siteWithPublicHome = $client->request('GET', '/api/site')->toArray();
        self::assertSame('/en', $siteWithPublicHome['home']['paths']['en']);
        self::assertSame(200, $client->request('GET', '/api/pages/en')->getStatusCode());
        self::assertSame(404, $client->request('GET', '/api/pages/de')->getStatusCode());
        $homeShape = $this->labels($navigation, $root);
        self::assertSame([['de' => 'Startseite']], $homeShape);
        $c->get(NavigationStore::class)->save(new NavigationEntry($id, ['en' => 'Builtin home', 'de' => 'Startseite'], 'page', ''));
        $emptyShape = $this->labels($navigation, $root);
        self::assertSame([['de' => 'Startseite']], $emptyShape);
        $map = $client->request('GET', '/api/sitemap')->toArray()['items'];
        self::assertCount(1, array_filter($map, static fn (array $entry): bool => '/en' === $entry['path']));
        self::assertCount(1, array_filter($map, static fn (array $entry): bool => '/de' === $entry['path']));

        // A public snapshot cannot claim the home while its page is trashed or outside its window.
        foreach ([['trashed' => true], ['trashed' => false, 'visible_from' => '2099-01-01 00:00:00'], ['visible_from' => null, 'visible_until' => '2000-01-01 00:00:00']] as $change) {
            $db->update('page', $change, ['id' => $home], ['trashed' => Types::BOOLEAN]);
            self::assertSame(['en' => 'builtin', 'de' => 'builtin'], $reader->resolve());
            $siteWithUnavailablePage = $client->request('GET', '/api/site')->toArray();
            self::assertArrayNotHasKey('en', $siteWithUnavailablePage['home']['paths']);
            self::assertSame(404, $client->request('GET', '/api/pages/en')->getStatusCode());
            self::assertSame([['en' => 'Builtin home', 'de' => 'Startseite']], array_column($navigation->publicView($root)['items'], 'labels'));
            self::assertCount(1, array_filter($client->request('GET', '/api/sitemap')->toArray()['items'], static fn (array $entry): bool => '/en' === $entry['path']));
        }
    }

    public function testManagedHomesUseAllBuildOutLanguagesRegardlessOfActiveSettings(): void
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();
        $c = self::getContainer();
        $c->get(DevelopmentPages::class)->load();
        $db = $c->get(Connection::class);
        $home = $db->fetchAssociative("SELECT p.id,p.node_id,p.version FROM page p JOIN page_path r ON r.page_id = p.id WHERE r.locale = 'en' AND r.path = '' AND r.current = TRUE");
        self::assertIsArray($home);
        $locales = ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'];
        $content = new \App\Core\Content\Domain\Content(Uuid::v7()->toRfc4122(), 'Home text', [new \App\Core\Content\Domain\Block(Uuid::v7()->toRfc4122(), 'text', 1, [], array_fill_keys($locales, ['body' => 'Public home text']))]);
        $c->get(\App\Core\Content\Application\ContentStore::class)->save($content, 0);
        $translations = array_map(static fn (string $locale): \App\Core\Content\Domain\PageTranslation => new \App\Core\Content\Domain\PageTranslation($locale, 'Public home', ''), $locales);
        $c->get(\App\Core\Content\Application\PageStore::class)->save(new \App\Core\Content\Domain\Page((string) $home['id'], (string) $home['node_id'], $translations, [new \App\Core\Content\Domain\PageContent($content->id)], version: (int) $home['version'] + 1), (int) $home['version']);

        foreach ($locales as $locale) {
            $c->get(TrustedPageWriter::class)->language((string) $home['id'], $locale);
        }
        $em = $c->get(\Doctrine\ORM\EntityManagerInterface::class);
        $settings = $em->find(\App\Core\Site\Domain\Settings::class, 1);
        self::assertInstanceOf(\App\Core\Site\Domain\Settings::class, $settings);
        \App\Tests\Support\SettingsEdit::apply($settings, locales: ['en', 'de', 'fr', 'es', 'nl']);
        $em->flush();
        $site = $client->request('GET', '/api/site')->toArray();
        self::assertSame(['en', 'de', 'fr', 'es', 'nl'], $site['locales']);
        self::assertEquals(array_combine($locales, array_map(static fn (string $locale): string => '/' . $locale, $locales)), $site['home']['paths']);
        $db->update('page_language_state', ['state' => 'draft'], ['page_id' => $home['id'], 'locale' => 'it']);
        $siteWithDraftHome = $client->request('GET', '/api/site')->toArray();
        self::assertSame('/it', $siteWithDraftHome['home']['paths']['it']);
        self::assertSame(404, $client->request('GET', '/api/pages/it')->getStatusCode());
    }

    public function testBuiltinHomeSitemapAndAlternatesUseOnlyTheFiveSiteLanguages(): void
    {
        $_SERVER['APP_LOCALES'] = '["en","de","fr","it","nl"]';

        try {
            $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
            $client->disableReboot();
            $c = self::getContainer();
            // The navigation entry can retain labels from languages disabled by the build-out.
            $reader = new PublishedHomeAddresses(
                $c->get(Connection::class),
                $c->get(ContentModel::class),
                $c->get(Clock::class),
                $c->get(PublishedTypes::class),
                $c->get(SiteLanguages::class),
                ['en', 'de', 'fr', 'it', 'nl', 'es', 'pl'],
            );
            $c->set(HomeAddresses::class, $reader);
            $root = 'nav:five-language-home';
            $id = Uuid::v7()->toRfc4122();
            $labels = array_fill_keys(['en', 'de', 'fr', 'it', 'nl', 'es', 'pl'], 'Builtin home');
            $trees = $c->get(Trees::class);
            $trees->run($root, function () use ($trees, $root, $id, $c, $labels): void {
                $trees->insertChild($root, $id);
                $c->get(NavigationStore::class)->save(new NavigationEntry($id, $labels, 'page', 'home'));
            });
            self::assertSame(array_fill_keys(['en', 'de', 'fr', 'it', 'nl'], 'builtin'), $c->get(HomeAddresses::class)->resolve());
            $items = $client->request('GET', '/api/sitemap')->toArray()['items'];
            $expected = ['/en', '/de', '/fr', '/it', '/nl'];
            self::assertSame($expected, array_column($items, 'path'));

            foreach ($items as $item) {
                self::assertSame($expected, array_column($item['alternates'], 'path'));
            }
        } finally {
            unset($_SERVER['APP_LOCALES']);
        }
    }

    /** @param array<array-key,mixed> $options */
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new ContentV4Kernel('test', true);
    }

    /** @return list<array<string,string>> */
    private function labels(ReadNavigation $navigation, string $root): array
    {
        return array_column($navigation->publicView($root)['items'], 'labels');
    }
}
