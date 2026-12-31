<?php

declare(strict_types=1);

namespace App\Tests\Functional\Site;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Identity\Domain\Profile;
use App\Core\Shared\Application\Trees;
use App\Core\Site\Application\PageStore;
use App\Core\Site\Domain\ManagedPage;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\StaffAccounts;
use PHPUnit\Framework\Attributes\DataProvider;
use Symfony\Component\Uid\Uuid;

final class PagesApiTest extends ApiTestCase
{
    use StaffAccounts;
    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    /** @return iterable<string, array{list<string>}> */
    public static function reservedGroups(): iterable
    {
        yield 'infrastructure' => [['admin', 'api', 'media', 'assets']];

        yield 'style guide' => [['styleguide']];

        yield 'contact and localized thanks prefixes' => [['contact', 'kontakt', 'contacto', 'contatti', 'contatto']];

        yield 'legal notice' => [['legal-notice', 'impressum', 'nota-prawna', 'mentions-legales', 'aviso-legal', 'juridische-informatie', 'note-legali']];

        yield 'privacy' => [['privacy', 'datenschutz', 'polityka-prywatnosci', 'confidentialite', 'privacidad', 'privacyverklaring', 'informativa-privacy']];

        yield 'terms' => [['terms', 'agb', 'regulamin', 'conditions-generales', 'condiciones', 'terminos-y-condiciones', 'algemene-voorwaarden', 'termini-e-condizioni']];

        yield 'newsletter token pages' => [['newsletter']];

        yield 'account redirects' => [['login', 'account']];

        yield 'configured build-out' => [['project-reserved']];
    }

    /** @param list<string> $segments */
    #[DataProvider('reservedGroups')]
    public function testReservedSlugsRejectCreationAndLeaveAnExistingPageResolvable(array $segments): void
    {
        $client = $this->admin();
        $this->save($client, 'listing', ['en' => 'Ordinary page'], page: ['published' => true]);
        $before = $client->request('GET', '/api/admin/pages')->toArray();

        foreach ($segments as $segment) {
            $response = $client->request('POST', '/api/admin/pages', ['json' => $this->body($before, 'listing', ['en' => $segment])]);
            self::assertSame(422, $response->getStatusCode(), $response->getContent(false));
            $this->assertNamedCollision($response->toArray(false)['violations'], $segment);
            self::assertSame($before, $client->request('GET', '/api/admin/pages')->toArray());
        }
        self::assertSame(200, $client->request('GET', '/api/pages/en/ordinary-page')->getStatusCode());
    }

    public function testOnlyExactStarterTopicsBlockManagedPages(): void
    {
        $client = $this->admin();
        $about = $this->save($client, 'listing', ['en' => 'About'], page: ['published' => true]);
        $this->save($client, 'listing', ['en' => 'Team'], $about['selectedId'], page: ['published' => true]);
        $before = $client->request('GET', '/api/admin/pages')->toArray();
        $response = $client->request('POST', '/api/admin/pages', ['json' => $this->body($before, 'listing', ['en' => 'Modules'], $about['selectedId'])]);
        self::assertSame(422, $response->getStatusCode(), $response->getContent(false));
        $this->assertNamedCollision($response->toArray(false)['violations'], 'about/modules');
        self::assertSame($before, $client->request('GET', '/api/admin/pages')->toArray());
        self::assertSame(200, $client->request('GET', '/api/pages/en/about')->getStatusCode());
        self::assertSame(200, $client->request('GET', '/api/pages/en/about/team')->getStatusCode());
    }

    public function testReservedPageUpdatesGroupAddressesAndMovesRollBackAndNeighbourPathsRemainAvailable(): void
    {
        $client = $this->admin();

        foreach (['Blog', 'Feed', 'Sitemap', 'Robots', 'Project reserved neighbour'] as $label) {
            $this->save($client, 'listing', ['en' => $label], page: ['published' => true]);
        }
        $created = $this->save($client, 'page', ['en' => 'Normal page'], content: $this->content('Normal page'));
        $normal = $this->page($created, $created['selectedId']);
        self::assertSame(200, $client->request('POST', '/api/admin/blog/posts/' . $normal['contentId'] . '/publish', ['json' => new \stdClass()])->getStatusCode());
        $state = $client->request('GET', '/api/admin/pages')->toArray();
        $response = $client->request('POST', '/api/admin/pages', ['json' => $this->body($state, 'group', ['en' => 'Library'])]);
        self::assertSame(200, $response->getStatusCode(), $response->getContent(false));
        $group = $response->toArray();
        $child = $this->save($client, 'listing', ['en' => 'Newsletter'], $group['selectedId'], page: ['published' => true]);
        $before = $client->request('GET', '/api/admin/pages')->toArray();
        $groupBody = $this->body($before, 'group', ['en' => 'Newsletter']);
        $update = $this->body($before, 'page', ['en' => 'Account'], page: ['version' => $normal['version']]);
        $move = ['revision' => $before['revision'], 'routesRevision' => $before['routesRevision'], 'parentId' => null, 'confirmPaths' => true];

        foreach ([['PUT', $group['selectedId'], $groupBody, 'newsletter'], ['PUT', $normal['ownerId'], $update, 'account'], ['POST', $child['selectedId'] . '/move', $move, 'newsletter']] as [$method, $path, $body, $named]) {
            $response = $client->request($method, '/api/admin/pages/' . $path, ['json' => $body]);
            self::assertSame(422, $response->getStatusCode(), $response->getContent(false));
            $this->assertNamedCollision($response->toArray(false)['violations'], $named);
            self::assertSame($before, $client->request('GET', '/api/admin/pages')->toArray());
        }

        foreach (['normal-page', 'blog', 'feed', 'sitemap', 'robots', 'project-reserved-neighbour', 'library/newsletter'] as $path) {
            self::assertSame(200, $client->request('GET', '/api/pages/en/' . $path)->getStatusCode(), $path);
        }
    }

    public function testANewReservationKeepsStoredPathsReadableButRejectsTheNextSaveUntilRepaired(): void
    {
        $client = $this->admin();
        $created = $this->save($client, 'listing', ['en' => 'Normal'], page: ['published' => true]);
        $page = $this->page($created, $created['selectedId']);
        $this->save($client, 'listing', ['en' => 'Unaffected'], page: ['published' => true]);
        // Simulate a reservation introduced after this Page was stored, without editing application configuration.
        $store = self::getContainer()->get(PageStore::class);
        $trees = self::getContainer()->get(Trees::class);
        $store->run(static fn () => $trees->run('nav:main', static function () use ($store, $page): void {
            $store->fence();
            $store->save(new ManagedPage($page['id'], $page['ownerId'], 'listing', ['en' => 'Normal'], ['en' => ['slug' => 'project-reserved', 'automatic' => false]], null, published: true, version: $page['version']));
        }));
        self::assertSame(200, $client->request('GET', '/api/pages/en/project-reserved')->getStatusCode());
        self::assertSame(200, $client->request('GET', '/api/pages/en/unaffected')->getStatusCode());
        $before = $client->request('GET', '/api/admin/pages')->toArray();
        $body = $this->body($before, 'listing', ['en' => 'Normal'], page: ['version' => $page['version'], 'slugs' => ['en' => ['slug' => 'project-reserved', 'automatic' => false]]]);
        $response = $client->request('PUT', '/api/admin/pages/' . $created['selectedId'], ['json' => $body]);
        self::assertSame(422, $response->getStatusCode());
        self::assertSame([['field' => 'slugs', 'code' => 'route_collision', 'path' => 'project-reserved', 'id' => $page['id']]], $response->toArray(false)['violations']);
        self::assertSame($before, $client->request('GET', '/api/admin/pages')->toArray());
        $repair = $this->body($before, 'listing', ['en' => 'Normal'], page: ['version' => $page['version'], 'published' => true]) + ['confirmPaths' => true];
        self::assertSame(200, $client->request('PUT', '/api/admin/pages/' . $created['selectedId'], ['json' => $repair])->getStatusCode());
        self::assertSame(200, $client->request('GET', '/api/pages/en/normal')->getStatusCode());
    }

    public function testNestedPagesListingFooterAndDeliberateSharedOrIndependentContentAreReal(): void
    {
        $client = $this->admin();
        $group = $this->save($client, 'group', ['en' => 'Editorial', 'de' => 'Redaktion']);
        $groupId = $group['selectedId'];
        $news = $this->save($client, 'listing', ['en' => 'News', 'de' => 'News'], $groupId, page: ['listing' => 'news', 'published' => true]);
        $newsId = $news['selectedId'];
        $newsPage = $this->page($news, $newsId);
        $top = $this->save($client, 'page', ['en' => 'Top News', 'de' => 'Top News'], $newsId, content: $this->content('Headline'));
        $topId = $top['selectedId'];
        $topPage = $this->page($top, $topId);
        self::assertSame('news/top-news', $topPage['paths']['de']);
        self::assertSame(404, $client->request('GET', '/api/pages/de/news/top-news')->getStatusCode());
        self::assertSame(200, $client->request('POST', '/api/admin/blog/posts/' . $topPage['contentId'] . '/publish', ['json' => new \stdClass()])->getStatusCode());
        $public = $client->request('GET', '/api/pages/de/news/top-news');
        self::assertSame(200, $public->getStatusCode());
        self::assertSame('/de/news/top-news', $public->toArray()['content']['path']);
        self::assertStringContainsString('Real article body', $public->toArray()['content']['bodyHtml']);
        // The public content is an allowlist: `kind` is a named field, and no other field is added next to it (issue 1424).
        $keys = array_keys($public->toArray()['content']);
        sort($keys);
        self::assertSame(['alternates', 'blocks', 'bodyHtml', 'categoryIds', 'excerpt', 'id', 'kind', 'locale', 'pageId', 'path', 'publishedAt', 'seo', 'slug', 'tagIds', 'tags', 'teaserMedia', 'teaserMediaId', 'title', 'updatedAt'], $keys);
        self::assertSame('page', $public->toArray()['content']['kind']);
        self::assertSame(['/de/news', '/de/news/top-news'], array_column($public->toArray()['breadcrumbs'], 'path'));
        $this->save($client, 'listing', ['en' => 'News', 'de' => 'News'], $groupId, page: ['id' => $newsPage['id'], 'version' => $newsPage['version'], 'listing' => 'news', 'published' => true, 'members' => [$topPage['id']]], id: $newsId);
        $listing = $client->request('GET', '/api/pages/de/news')->toArray();
        self::assertSame(1, $listing['total']);
        self::assertSame($topPage['id'], $listing['items'][0]['pageId']);
        $blog = $this->save($client, 'listing', ['en' => 'Blog', 'de' => 'Blog'], page: ['published' => true]);
        self::assertSame(0, $client->request('GET', '/api/pages/de/blog')->toArray()['total'], 'Blog is not the global union of published content.');
        $alias = $this->save($client, 'link', ['en' => 'Also in Footer', 'de' => 'Auch in der Fußzeile'], root: 'nav:footer', target: ['type' => 'managed', 'value' => $topPage['id']]);
        self::assertCount(3, $alias['pages'], 'An extra appearance does not create another Page or content.');
        $menus = $client->request('GET', '/api/navigation')->toArray();
        self::assertTrue($menus['items'][0]['group']);
        self::assertSame('/de/news', $menus['items'][0]['children'][0]['paths']['de']);
        self::assertSame('/de/news/top-news', $menus['footer'][0]['paths']['de']);
        $shared = $this->save($client, 'page', ['en' => 'Shared view', 'de' => 'Zweite Ansicht'], root: 'nav:footer', page: ['contentMode' => 'shared', 'sourcePageId' => $topPage['id']]);
        $sharedPage = $this->page($shared, $shared['selectedId']);
        self::assertNotSame($topPage['id'], $sharedPage['id']);
        self::assertSame($topPage['contentId'], $sharedPage['contentId']);
        self::assertSame(200, $client->request('GET', '/api/pages/de/zweite-ansicht')->getStatusCode());
        $copy = $this->save($client, 'page', ['en' => 'Independent copy', 'de' => 'Eigene Kopie'], root: 'nav:footer', page: ['contentMode' => 'copy', 'sourcePageId' => $topPage['id']]);
        $copyPage = $this->page($copy, $copy['selectedId']);
        self::assertNotSame($topPage['contentId'], $copyPage['contentId']);
        self::assertSame('draft', $client->request('GET', '/api/admin/blog/posts/' . $copyPage['contentId'])->toArray()['status']);
        $link = $this->save($client, 'link', ['en' => 'External', 'de' => 'Extern'], target: ['type' => 'link', 'value' => 'https://example.org/path']);
        $child = $this->save($client, 'listing', ['en' => 'Standalone', 'de' => 'Eigenständig'], $link['selectedId'], page: ['published' => true]);
        self::assertSame('eigenstaendig', $this->page($child, $child['selectedId'])['paths']['de'], 'Link targets never become a URL prefix.');
        self::assertSame([], self::getContainer()->get(Trees::class)->check('nav:main'));
        self::assertSame([], self::getContainer()->get(Trees::class)->check('nav:footer'));
        self::assertNotEmpty($blog['selectedId']);
    }

    public function testPreviewAddressEqualsTheRealPublicPathAtRootBelowGroupsAndListings(): void
    {
        $client = $this->admin();
        $preview = static fn (?string $parent): string => $client->request('POST', '/api/admin/pages/preview', ['json' => ['labels' => ['de' => 'Draft Check'], 'slugs' => ['de' => ['slug' => '', 'automatic' => true]], 'parentId' => $parent]])->toArray()['paths']['de'];
        self::assertSame('/de/draft-check', $preview(null));
        $off = $this->save($client, 'group', ['en' => 'Editorial', 'de' => 'Redaktion']);
        self::assertSame('/de/draft-check', $preview($off['selectedId']), 'A Group without its name in the address adds no segment.');
        $state = $client->request('GET', '/api/admin/pages?root=nav:main')->toArray();
        $body = $this->body($state, 'group', ['en' => 'Magazine', 'de' => 'Magazin']) + ['address' => ['enabled' => true]];
        $on = $client->request('POST', '/api/admin/pages?root=nav:main', ['json' => $body]);
        self::assertSame(200, $on->getStatusCode(), $on->getContent(false));
        self::assertSame('/de/magazin/draft-check', $preview($on->toArray()['selectedId']));
        $news = $this->save($client, 'listing', ['en' => 'Top News', 'de' => 'Top News'], page: ['listing' => 'news', 'published' => true]);
        self::assertSame('/de/top-news/draft-check', $preview($news['selectedId']));
    }

    public function testSlugModeReloadCollisionReservedPathsAndStaleContentOrStructureAreProtected(): void
    {
        $client = $this->admin();
        $created = $this->save($client, 'page', ['en' => 'First page', 'de' => 'Erste Seite'], content: $this->content('Original'));
        $id = $created['selectedId'];
        $page = $this->page($created, $id);
        $slugs = ['en' => ['slug' => 'custom-address', 'automatic' => false], 'de' => ['slug' => 'eigene-adresse', 'automatic' => false]];
        $manual = $this->save($client, 'page', ['en' => 'Renamed page', 'de' => 'Neuer Name'], page: ['version' => $page['version'], 'slugs' => $slugs], id: $id);
        $page = $this->page($manual, $id);
        self::assertSame('eigene-adresse', $page['paths']['de']);
        self::assertFalse($page['slugs']['de']['automatic']);
        $reload = $client->request('GET', '/api/admin/pages')->toArray();
        self::assertSame($page, $this->page($reload, $id));
        $restored = $this->save($client, 'page', ['en' => 'Renamed page', 'de' => 'Neuer Name'], page: ['version' => $page['version']], id: $id);
        $page = $this->page($restored, $id);
        self::assertTrue($page['slugs']['de']['automatic']);
        self::assertSame('neuer-name', $page['paths']['de']);
        $client->request('POST', '/api/admin/blog/posts/' . $page['contentId'] . '/publish', ['json' => new \stdClass()]);
        $state = $client->request('GET', '/api/admin/pages')->toArray();
        $body = $this->body($state, 'page', ['en' => 'New published address', 'de' => 'Neue Adresse'], page: ['version' => $page['version']]);
        self::assertSame(422, $client->request('PUT', '/api/admin/pages/' . $id, ['json' => $body])->getStatusCode());
        self::assertSame(200, $client->request('GET', '/api/pages/de/neuer-name')->getStatusCode());
        $body['confirmPaths'] = true;
        $confirmed = $client->request('PUT', '/api/admin/pages/' . $id, ['json' => $body]);
        self::assertSame(200, $confirmed->getStatusCode());
        self::assertSame('/de/neue-adresse', $client->request('GET', '/api/pages/de/neuer-name')->toArray()['redirectTo']);
        self::assertSame(200, $client->request('GET', '/api/pages/de/neue-adresse')->getStatusCode());
        self::assertSame(409, $client->request('PUT', '/api/admin/pages/' . $id, ['json' => $body])->getStatusCode());
        $current = $client->request('GET', '/api/admin/pages')->toArray();
        self::assertSame(422, $client->request('POST', '/api/admin/pages', ['json' => $this->body($current, 'listing', ['en' => 'Contact', 'de' => 'Kontakt'])])->getStatusCode());
        self::assertSame(422, $client->request('POST', '/api/admin/pages', ['json' => $this->body($current, 'listing', ['en' => 'New published address', 'de' => 'Neue Adresse'])])->getStatusCode());
        self::assertSame($current, $client->request('GET', '/api/admin/pages')->toArray(), 'Rejected route changes leave the whole forest unchanged.');
    }

    public function testPublishedAddressHistoryIsOneHopLanguageSpecificAndReleasedOnTakeover(): void
    {
        $client = $this->admin();
        $labels = ['en' => 'First address', 'de' => 'Erste Adresse', 'pl' => 'Pierwszy adres', 'fr' => 'Premiere adresse', 'es' => 'Primera direccion', 'nl' => 'Eerste adres', 'it' => 'Primo indirizzo'];
        $state = $this->save($client, 'listing', $labels, page: ['published' => true]);
        $owner = $state['selectedId'];
        $original = $this->page($state, $owner);
        $page = $original;

        foreach (['Second address', 'Final address'] as $title) {
            $before = $client->request('GET', '/api/admin/pages')->toArray();
            $labels = array_map(static fn (string $label): string => $label . ' ' . $title, $labels);
            $body = $this->body($before, 'listing', $labels, page: ['version' => $page['version'], 'published' => true]) + ['confirmPaths' => true];
            $saved = $client->request('PUT', '/api/admin/pages/' . $owner, ['json' => $body]);
            self::assertSame(200, $saved->getStatusCode(), $saved->getContent(false));
            $page = $this->page($saved->toArray(), $owner);
        }

        foreach ($original['paths'] as $locale => $path) {
            $response = $client->request('GET', '/api/pages/' . $locale . '/' . $path)->toArray();
            self::assertSame('/' . $locale . '/' . $page['paths'][$locale], $response['redirectTo']);
            self::assertNull($response['content']);
            self::assertSame([], $response['items']);
        }
        $feed = $client->request('GET', '/api/blog/feed/en?category=first-address')->toArray();
        self::assertSame('/en/' . $page['paths']['en'], $feed['category']['redirectPath']);
        self::assertSame('http://localhost/en/' . $page['paths']['en'] . '/feed.xml', $feed['href']);
        $sitemap = array_column($client->request('GET', '/api/blog/sitemap')->toArray()['items'], 'path');
        self::assertContains('/en/' . $page['paths']['en'], $sitemap);
        self::assertNotContains('/en/first-address', $sitemap);
        $taken = $this->save($client, 'listing', ['en' => 'First address'], page: ['published' => true]);
        self::assertNull($client->request('GET', '/api/pages/en/first-address')->toArray()['redirectTo']);
        $replacement = $this->page($taken, $taken['selectedId']);
        $state = $client->request('GET', '/api/admin/pages')->toArray();
        $body = $this->body($state, 'listing', ['en' => 'Replacement address'], page: ['version' => $replacement['version'], 'published' => true]) + ['confirmPaths' => true];
        self::assertSame(200, $client->request('PUT', '/api/admin/pages/' . $replacement['ownerId'], ['json' => $body])->getStatusCode());
        self::assertSame('/en/replacement-address', $client->request('GET', '/api/pages/en/first-address')->toArray()['redirectTo']);
        $state = $client->request('GET', '/api/admin/pages')->toArray();
        $url = '/api/admin/pages/' . $replacement['ownerId'] . '?revision=' . $state['revision'] . '&routesRevision=' . $state['routesRevision'] . '&confirm=true&confirmPaths=true';
        self::assertSame(204, $client->request('DELETE', $url, ['headers' => ['Content-Type' => 'application/json']])->getStatusCode());
        self::assertSame(404, $client->request('GET', '/api/pages/en/first-address')->getStatusCode(), 'Removing a listing withdraws its address.');
        self::assertSame(404, $client->request('HEAD', '/api/pages/en/replacement-address')->getStatusCode());
        self::assertSame(404, $client->request('GET', '/api/pages/en/never-published')->getStatusCode());
    }

    public function testHistoryFollowsPublicContentWhenItIsPlacedAgainAndCurrentDraftsStillWin(): void
    {
        $client = $this->admin();
        $state = $this->save($client, 'page', ['en' => 'Before replacement'], content: $this->content('Reusable history'));
        $page = $this->page($state, $state['selectedId']);
        $contentId = $page['contentId'];
        self::assertSame(200, $client->request('POST', '/api/admin/blog/posts/' . $contentId . '/publish', ['json' => new \stdClass()])->getStatusCode());
        $state = $client->request('GET', '/api/admin/pages')->toArray();
        $body = $this->body($state, 'page', ['en' => 'After rename'], page: ['version' => $page['version']]) + ['confirmPaths' => true];
        self::assertSame(200, $client->request('PUT', '/api/admin/pages/' . $page['ownerId'], ['json' => $body])->getStatusCode());
        $state = $client->request('GET', '/api/admin/pages')->toArray();
        $url = '/api/admin/pages/' . $page['ownerId'] . '?revision=' . $state['revision'] . '&routesRevision=' . $state['routesRevision'] . '&confirm=true&confirmPaths=true';
        self::assertSame(204, $client->request('DELETE', $url, ['headers' => ['Content-Type' => 'application/json']])->getStatusCode());

        foreach (['before-replacement', 'after-rename'] as $path) {
            self::assertSame(404, $client->request('GET', '/api/pages/en/' . $path)->getStatusCode());
        }
        $this->save($client, 'page', ['en' => 'New placement'], page: ['contentMode' => 'existing', 'contentId' => $contentId]);

        foreach (['before-replacement', 'after-rename'] as $path) {
            self::assertSame('/en/new-placement', $client->request('GET', '/api/pages/en/' . $path)->toArray()['redirectTo']);
        }
        $content = $client->request('GET', '/api/admin/blog/posts/' . $contentId)->toArray();
        self::assertSame(200, $client->request('POST', '/api/admin/blog/posts/' . $contentId . '/trash', ['json' => ['version' => $content['version']]])->getStatusCode());

        foreach (['before-replacement', 'after-rename', 'new-placement'] as $path) {
            self::assertSame(410, $client->request('GET', '/api/pages/en/' . $path)->getStatusCode());
        }
        $this->save($client, 'page', ['en' => 'Before replacement'], content: $this->content('Draft takeover'));
        self::assertSame(404, $client->request('GET', '/api/pages/en/before-replacement')->getStatusCode(), 'The current draft wins over former content history.');
    }

    public function testDraftLanguageHistoryNeverRedirectsAndWithdrawalCanResume(): void
    {
        $client = $this->admin();
        $saved = $this->save($client, 'page', ['en' => 'Draft first', 'de' => 'Deutsch'], content: $this->content('Language privacy'));
        $page = $this->page($saved, $saved['selectedId']);
        $id = $page['ownerId'];
        $stateUrl = '/api/admin/content/' . $page['contentId'] . '/languages/';
        $de = $client->request('POST', $stateUrl . 'de/state', ['json' => ['to' => 'published']]);
        self::assertSame(200, $de->getStatusCode(), $de->getContent(false));
        self::assertSame(200, $client->request('GET', '/api/pages/de/deutsch')->getStatusCode());

        foreach (['Draft second', 'Published address'] as $label) {
            $state = $client->request('GET', '/api/admin/pages')->toArray();
            $page = $this->page($state, $id);
            $body = $this->body($state, 'page', ['en' => $label, 'de' => 'Deutsch'], page: ['version' => $page['version']]) + ['confirmPaths' => true];
            self::assertSame(200, $client->request('PUT', '/api/admin/pages/' . $id, ['json' => $body])->getStatusCode());
            self::assertSame(404, $client->request('GET', '/api/pages/en/draft-first')->getStatusCode(), 'An English draft never inherits German publication.');
        }
        self::assertSame(404, $client->request('GET', '/api/pages/en/draft-second')->getStatusCode());
        self::assertSame(200, $client->request('POST', $stateUrl . 'en/state', ['json' => ['to' => 'published']])->getStatusCode());
        $state = $client->request('GET', '/api/admin/pages')->toArray();
        $page = $this->page($state, $id);
        $body = $this->body($state, 'page', ['en' => 'Current address', 'de' => 'Deutsch'], page: ['version' => $page['version']]) + ['confirmPaths' => true];
        self::assertSame(200, $client->request('PUT', '/api/admin/pages/' . $id, ['json' => $body])->getStatusCode());
        self::assertSame('/en/current-address', $client->request('GET', '/api/pages/en/published-address')->toArray()['redirectTo']);
        self::assertSame(200, $client->request('POST', $stateUrl . 'en/state', ['json' => ['to' => 'draft']])->getStatusCode());
        self::assertSame(404, $client->request('GET', '/api/pages/en/published-address')->getStatusCode());
        self::assertSame(404, $client->request('GET', '/api/pages/en/current-address')->getStatusCode());
        self::assertSame(200, $client->request('POST', $stateUrl . 'en/state', ['json' => ['to' => 'published']])->getStatusCode());
        self::assertSame('/en/current-address', $client->request('GET', '/api/pages/en/published-address')->toArray()['redirectTo']);
        $takeover = $this->save($client, 'page', ['en' => 'Published address'], content: $this->content('Never public replacement'));
        self::assertSame(404, $client->request('GET', '/api/pages/en/published-address')->getStatusCode(), 'A draft taking an old address never redirects or inherits Gone.');
        $replacement = $this->page($takeover, $takeover['selectedId']);
        $draft = $client->request('GET', '/api/admin/blog/posts/' . $replacement['contentId'])->toArray();
        self::assertSame(200, $client->request('POST', '/api/admin/blog/posts/' . $replacement['contentId'] . '/trash', ['json' => ['version' => $draft['version']]])->getStatusCode());
        self::assertSame(404, $client->request('GET', '/api/pages/en/published-address')->getStatusCode());
    }

    public function testHistoricalPageBelowATagSegmentIsNotSwallowedByTheDynamicTagFallback(): void
    {
        $client = $this->admin();
        $saved = $this->save($client, 'listing', ['en' => 'Archive'], page: ['published' => true]);
        $listing = $this->page($saved, $saved['selectedId']);
        $body = $this->body($saved, 'group', ['en' => 'Tag'], $listing['ownerId']);
        $body['address'] = ['enabled' => true];
        $group = $client->request('POST', '/api/admin/pages', ['json' => $body]);
        self::assertSame(200, $group->getStatusCode(), $group->getContent(false));
        $parent = $group->toArray()['selectedId'];
        $saved = $this->save($client, 'page', ['en' => 'Former article'], $parent, content: $this->content('Article'));
        $page = $this->page($saved, $saved['selectedId']);
        self::assertSame(200, $client->request('POST', '/api/admin/blog/posts/' . $page['contentId'] . '/publish', ['json' => new \stdClass()])->getStatusCode());
        self::assertSame(200, $client->request('GET', '/api/pages/en/archive/tag/former-article')->getStatusCode());
        $state = $client->request('GET', '/api/admin/pages')->toArray();
        $body = $this->body($state, 'page', ['en' => 'Current article'], $parent, page: ['version' => $page['version']]) + ['confirmPaths' => true];
        self::assertSame(200, $client->request('PUT', '/api/admin/pages/' . $page['ownerId'], ['json' => $body])->getStatusCode());
        self::assertSame('/en/archive/tag/current-article', $client->request('GET', '/api/pages/en/archive/tag/former-article')->toArray()['redirectTo']);
    }

    public function testAppearanceDeletionKeepsOtherRoutesAndSharedContentAndEditorialCannotFetchMenus(): void
    {
        $client = $this->admin();
        $created = $this->save($client, 'page', ['en' => 'Original', 'de' => 'Original'], content: $this->content('Reusable'));
        $original = $this->page($created, $created['selectedId']);
        $this->save($client, 'link', ['en' => 'Footer reference', 'de' => 'Fußzeile'], root: 'nav:footer', target: ['type' => 'managed', 'value' => $original['id']]);
        $state = $client->request('GET', '/api/admin/pages')->toArray();
        $url = '/api/admin/pages/' . $original['ownerId'] . '?revision=' . $state['revision'] . '&routesRevision=' . $state['routesRevision'] . '&confirm=true&confirmPaths=true';
        self::assertSame(204, $client->request('DELETE', $url, ['headers' => ['Content-Type' => 'application/json']])->getStatusCode());
        self::assertSame(200, $client->request('GET', '/api/admin/blog/posts/' . $original['contentId'])->getStatusCode());
        $footer = $client->request('GET', '/api/admin/pages?root=nav:footer')->toArray();
        self::assertCount(1, $footer['pages']);
        self::assertNotSame($original['ownerId'], $footer['pages'][0]['ownerId']);
        $editor = self::staff('editorial-pages@example.org', profiles: [Profile::Editorial]);
        self::signInAs($client, $editor);
        self::assertSame(403, $client->request('GET', '/api/admin/pages')->getStatusCode());
        self::assertSame(403, $client->request('GET', '/api/admin/navigation')->getStatusCode());
        self::assertSame(200, $client->request('GET', '/api/admin/blog/posts/' . $original['contentId'])->getStatusCode());
        self::assertStringNotContainsString('Footer reference', $client->request('GET', '/api/admin/pages')->getContent(false));
    }

    public function testLocalizedPreviewIsReadOnlyAndContentDeletionDetachesEverySharedPageAtomically(): void
    {
        $client = $this->admin();
        $before = $client->request('GET', '/api/admin/pages')->toArray();
        $preview = $client->request('POST', '/api/admin/pages/preview', ['json' => ['labels' => ['en' => 'A fresh page', 'de' => 'Über Größe'], 'slugs' => ['en' => ['slug' => 'ignored', 'automatic' => true], 'de' => ['slug' => 'ignored', 'automatic' => true]], 'parentId' => null]]);
        self::assertSame(200, $preview->getStatusCode(), $preview->getContent(false));
        self::assertSame('ueber-groesse', $preview->toArray()['slugs']['de']['slug']);
        self::assertSame('/de/ueber-groesse', $preview->toArray()['paths']['de']);
        self::assertSame($before, $client->request('GET', '/api/admin/pages')->toArray());
        $saved = $this->save($client, 'page', ['en' => 'Original', 'de' => 'Original'], content: $this->content('Shared text'));
        $page = $this->page($saved, $saved['selectedId']);
        $shared = $this->save($client, 'page', ['en' => 'Second route', 'de' => 'Zweite Adresse'], root: 'nav:footer', page: ['contentMode' => 'shared', 'sourcePageId' => $page['id']]);
        $second = $this->page($shared, $shared['selectedId']);
        self::assertSame(200, $client->request('POST', '/api/admin/blog/posts/' . $page['contentId'] . '/publish', ['json' => new \stdClass()])->getStatusCode());
        self::assertSame(200, $client->request('GET', '/api/pages/en/original')->getStatusCode());
        self::assertSame(200, $client->request('GET', '/api/pages/en/second-route')->getStatusCode());
        $version = $client->request('GET', '/api/admin/blog/posts/' . $page['contentId'])->toArray()['version'];
        self::assertSame(200, $client->request('POST', '/api/admin/blog/posts/' . $page['contentId'] . '/trash', ['json' => ['version' => $version]])->getStatusCode());
        $stale = $client->request('GET', '/api/admin/pages')->toArray();
        self::assertSame(204, $client->request('DELETE', '/api/admin/blog/posts/' . $page['contentId'], ['headers' => ['Content-Type' => 'application/json']])->getStatusCode());
        $current = $client->request('GET', '/api/admin/pages')->toArray();
        self::assertNotSame($stale['routesRevision'], $current['routesRevision']);

        foreach ([$page, $second] as $old) {
            $detached = $this->page($current, $old['ownerId']);
            self::assertNull($detached['contentId']);
            self::assertSame($old['version'] + 1, $detached['version']);
        }
        self::assertSame(410, $client->request('GET', '/api/pages/en/original')->getStatusCode());
        self::assertSame(410, $client->request('GET', '/api/blog/feed/en?category=original')->getStatusCode());
        self::assertSame(410, $client->request('GET', '/api/pages/en/second-route')->getStatusCode());
        $restored = $this->save($client, 'page', ['en' => 'Original', 'de' => 'Original'], page: ['version' => $page['version'] + 1], content: $this->content('Replacement draft'), id: $page['ownerId']);
        self::assertNotSame($page['contentId'], $this->page($restored, $page['ownerId'])['contentId']);
        self::assertSame(404, $client->request('GET', '/api/pages/en/original')->getStatusCode(), 'Replacement content is a draft; restoring a reference never publishes it.');
        $replacement = $this->page($restored, $page['ownerId']);
        $content = $client->request('GET', '/api/admin/blog/posts/' . $replacement['contentId'])->toArray();
        self::assertSame(200, $client->request('POST', '/api/admin/blog/posts/' . $replacement['contentId'] . '/trash', ['json' => ['version' => $content['version']]])->getStatusCode());
        self::assertSame(404, $client->request('GET', '/api/pages/en/original')->getStatusCode(), 'A new draft never inherits the old content tombstone.');
    }

    public function testWholeForestCasAndContentCasRejectWithoutPartialPlacementWrites(): void
    {
        $client = $this->admin();
        $saved = $this->save($client, 'page', ['en' => 'Stable page'], content: $this->content('Initial content'));
        $page = $this->page($saved, $saved['selectedId']);
        $staleFooter = $client->request('GET', '/api/admin/pages?root=nav:footer')->toArray();
        $changed = $this->save($client, 'page', ['en' => 'Renamed route'], page: ['version' => $page['version']], id: $page['ownerId']);
        self::assertSame(409, $client->request('POST', '/api/admin/pages?root=nav:footer', ['json' => $this->body($staleFooter, 'group', ['en' => 'Stale other root'])])->getStatusCode());
        self::assertSame([], $client->request('GET', '/api/admin/pages?root=nav:footer')->toArray()['items']);
        $post = $client->request('GET', '/api/admin/blog/posts/' . $page['contentId'])->toArray();
        $replacement = array_intersect_key($post, array_flip(['version', 'status', 'publishedAt', 'teaserMediaId', 'categoryIds', 'tagIds', 'translations']));
        $replacement['translations'][0]['title'] = 'Concurrent edit';
        self::assertSame(200, $client->request('PUT', '/api/admin/blog/posts/' . $page['contentId'], ['json' => $replacement])->getStatusCode());
        $current = $client->request('GET', '/api/admin/pages')->toArray();
        $stale = array_intersect_key($post, array_flip(['version', 'status', 'publishedAt', 'teaserMediaId', 'categoryIds', 'tagIds', 'translations']));
        $input = $this->body($current, 'page', ['en' => 'Must not survive'], page: ['version' => $this->page($changed, $page['ownerId'])['version']], content: $stale);
        self::assertSame(409, $client->request('PUT', '/api/admin/pages/' . $page['ownerId'], ['json' => $input])->getStatusCode());
        self::assertSame($current, $client->request('GET', '/api/admin/pages')->toArray());
        self::assertSame('Concurrent edit', $client->request('GET', '/api/admin/blog/posts/' . $page['contentId'])->toArray()['translations'][0]['title']);
        self::assertSame(422, $client->request('PUT', '/api/admin/navigation/' . $page['ownerId'], ['json' => ['revision' => $current['revision'], 'labels' => ['en' => 'Bypass'], 'target' => ['type' => 'page', 'value' => 'contact'], 'visible' => true, 'newTab' => false, 'parentId' => null]])->getStatusCode(), 'A legacy menu replacement cannot orphan a managed Page.');
        self::assertSame($current, $client->request('GET', '/api/admin/pages')->toArray());
    }

    public function testConvertingTheLastListingPlacementRequiresExplicitMembershipRemovalAndRollsBackOtherwise(): void
    {
        $client = $this->admin();
        $saved = $this->save($client, 'page', ['en' => 'Retained member'], content: $this->content('Retained content'));
        $member = $this->page($saved, $saved['selectedId']);

        foreach (['group', 'link'] as $kind) {
            $state = $this->save($client, 'listing', ['en' => 'Curated ' . $kind], page: ['members' => [$member['id']], 'published' => true]);
            $entryId = $state['selectedId'];
            $listing = $this->page($state, $entryId);
            $body = $this->body($state, $kind, ['en' => 'Converted ' . $kind], target: ['type' => 'page', 'value' => 'contact']);
            $state = $client->request('GET', '/api/admin/pages')->toArray();
            $body['confirmPaths'] = true;
            $response = $client->request('PUT', '/api/admin/pages/' . $entryId, ['json' => $body]);
            self::assertSame(422, $response->getStatusCode());
            self::assertContains(['field' => 'page', 'code' => 'membership_confirmation'], $response->toArray(false)['violations']);
            self::assertSame($state, $client->request('GET', '/api/admin/pages')->toArray(), 'An unconfirmed conversion cannot change the listing, its members, routes or tree.');
            $body['confirmMembershipRemoval'] = true;
            $response = $client->request('PUT', '/api/admin/pages/' . $entryId, ['json' => $body]);
            self::assertSame(200, $response->getStatusCode(), $response->getContent(false));
            self::assertNotContains($listing['id'], array_column($response->toArray()['pages'], 'id'));
            self::assertSame($member, $this->page($response->toArray(), $member['ownerId']));
            self::assertSame(200, $client->request('GET', '/api/admin/blog/posts/' . $member['contentId'])->getStatusCode());
        }
    }

    public function testConvertingAListingWithAnotherPlacementPromotesThatPlacementAndKeepsMembership(): void
    {
        $client = $this->admin();
        $saved = $this->save($client, 'page', ['en' => 'Shared member'], content: $this->content('Shared member content'));
        $member = $this->page($saved, $saved['selectedId']);
        $state = $this->save($client, 'listing', ['en' => 'Shared listing'], page: ['members' => [$member['id']]]);
        $listing = $this->page($state, $state['selectedId']);
        $footer = $this->save($client, 'link', ['en' => 'Listing reference'], root: 'nav:footer', target: ['type' => 'managed', 'value' => $listing['id']]);
        $state = $client->request('GET', '/api/admin/pages')->toArray();
        $body = $this->body($state, 'group', ['en' => 'Now a group']);
        self::assertSame(200, $client->request('PUT', '/api/admin/pages/' . $listing['ownerId'], ['json' => $body])->getStatusCode());
        $promoted = $this->page($client->request('GET', '/api/admin/pages?root=nav:footer')->toArray(), $footer['selectedId']);
        self::assertSame($listing['id'], $promoted['id']);
        self::assertSame([$member['id']], $promoted['members']);
    }

    public function testPagesAndLegacyDeletionRequireExplicitSavedSelectionConsentAndPreserveOtherAppearances(): void
    {
        $client = $this->admin();
        $saved = $this->save($client, 'page', ['en' => 'Deletion member'], content: $this->content('Retained deletion content'));
        $member = $this->page($saved, $saved['selectedId']);

        foreach (['pages', 'navigation'] as $endpoint) {
            $saved = $this->save($client, 'listing', ['en' => 'Delete ' . $endpoint], page: ['members' => [$member['id']], 'published' => true]);
            $listing = $this->page($saved, $saved['selectedId']);
            $before = $client->request('GET', '/api/admin/pages')->toArray();
            $url = '/api/admin/' . $endpoint . '/' . $listing['ownerId'] . '?revision=' . $before['revision'] . '&routesRevision=' . $before['routesRevision'] . '&confirm=true&confirmPaths=true';

            foreach (['', '&confirmMembershipRemoval=false', '&confirmMembershipRemoval=1'] as $unconfirmed) {
                $response = $client->request('DELETE', $url . $unconfirmed, ['headers' => ['Content-Type' => 'application/json']]);
                self::assertSame(422, $response->getStatusCode(), $response->getContent(false));
                self::assertContains(['field' => 'page', 'code' => 'membership_confirmation'], $response->toArray(false)['violations']);
                self::assertSame($before, $client->request('GET', '/api/admin/pages')->toArray());
            }
            self::assertSame(204, $client->request('DELETE', $url . '&confirmMembershipRemoval=true', ['headers' => ['Content-Type' => 'application/json']])->getStatusCode());
            self::assertNotContains($listing['id'], array_column($client->request('GET', '/api/admin/pages')->toArray()['pages'], 'id'));
            self::assertSame(200, $client->request('GET', '/api/admin/blog/posts/' . $member['contentId'])->getStatusCode());

            $saved = $this->save($client, 'listing', ['en' => 'Promoted ' . $endpoint], page: ['members' => [$member['id']]]);
            $listing = $this->page($saved, $saved['selectedId']);
            $reference = $this->save($client, 'link', ['en' => 'Other ' . $endpoint], root: 'nav:footer', target: ['type' => 'managed', 'value' => $listing['id']]);
            $before = $client->request('GET', '/api/admin/pages')->toArray();
            $url = '/api/admin/' . $endpoint . '/' . $listing['ownerId'] . '?revision=' . $before['revision'] . '&routesRevision=' . $before['routesRevision'] . '&confirm=true&confirmPaths=true';
            self::assertSame(204, $client->request('DELETE', $url, ['headers' => ['Content-Type' => 'application/json']])->getStatusCode());
            $promoted = $this->page($client->request('GET', '/api/admin/pages?root=nav:footer')->toArray(), $reference['selectedId']);
            self::assertSame($listing['id'], $promoted['id']);
            self::assertSame([$member['id']], $promoted['members']);
        }
    }

    public function testRootClearAndDeleteRequireSelectionConsentAndRollBackEarlierNodeRemovals(): void
    {
        $client = $this->admin();
        $saved = $this->save($client, 'page', ['en' => 'Root member'], content: $this->content('Retained root content'));
        $member = $this->page($saved, $saved['selectedId']);
        $catalog = $client->request('GET', '/api/admin/navigation/roots')->toArray();
        $created = $client->request('POST', '/api/admin/navigation/roots', ['json' => ['revision' => $catalog['revision'], 'labels' => ['en' => 'Disposable root']]]);
        self::assertSame(201, $created->getStatusCode());
        $custom = array_first(array_diff(array_column($created->toArray()['items'], 'key'), array_column($catalog['items'], 'key')));
        self::assertIsString($custom);

        foreach (['nav:footer', $custom] as $root) {
            $saved = $this->save($client, 'listing', ['en' => 'Root selection'], root: $root, page: ['members' => [$member['id']]]);
            $listing = $this->page($saved, $saved['selectedId']);
            $this->save($client, 'group', ['en' => 'Removed first inside transaction'], root: $root);
            $before = $client->request('GET', '/api/admin/pages?root=' . $root)->toArray();
            $catalogBefore = $client->request('GET', '/api/admin/navigation/roots')->toArray();
            $preview = $client->request('GET', '/api/admin/navigation/roots/' . $root . '/removal')->toArray()['removal'];
            $body = array_intersect_key($preview, array_flip(['revision', 'treeRevision', 'usageRevision'])) + ['confirm' => true];

            foreach ([[], ['confirmMembershipRemoval' => false]] as $unconfirmed) {
                $response = $client->request('POST', '/api/admin/navigation/roots/' . $root . '/remove', ['json' => $body + $unconfirmed]);
                self::assertSame(422, $response->getStatusCode(), $response->getContent(false));
                self::assertContains(['field' => 'page', 'code' => 'membership_confirmation'], $response->toArray(false)['violations']);
                self::assertSame($before, $client->request('GET', '/api/admin/pages?root=' . $root)->toArray());
                self::assertSame($catalogBefore, $client->request('GET', '/api/admin/navigation/roots')->toArray());
                self::assertSame($preview, $client->request('GET', '/api/admin/navigation/roots/' . $root . '/removal')->toArray()['removal']);
            }
            $response = $client->request('POST', '/api/admin/navigation/roots/' . $root . '/remove', ['json' => $body + ['confirmMembershipRemoval' => true]]);
            self::assertSame(200, $response->getStatusCode(), $response->getContent(false));
            self::assertNotContains($listing['id'], array_column($client->request('GET', '/api/admin/pages')->toArray()['pages'], 'id'));
            self::assertSame(200, $client->request('GET', '/api/admin/blog/posts/' . $member['contentId'])->getStatusCode());
            self::assertSame('nav:footer' === $root ? 200 : 404, $client->request('GET', '/api/admin/pages?root=' . $root)->getStatusCode());
        }
    }

    public function testRootConsentChecksOriginalSelectionsBeforeDeletingTheirMemberPagesOrInternalAppearances(): void
    {
        $client = $this->admin();
        $saved = $this->save($client, 'listing', ['en' => 'Parent listing'], root: 'nav:footer');
        $listing = $this->page($saved, $saved['selectedId']);
        $saved = $this->save($client, 'page', ['en' => 'Member removed before parent'], parent: $listing['ownerId'], root: 'nav:footer', content: $this->content('Member survives as editorial content'));
        $member = $this->page($saved, $saved['selectedId']);
        $this->save($client, 'listing', ['en' => 'Parent listing'], root: 'nav:footer', page: ['version' => $listing['version'], 'members' => [$member['id']]], id: $listing['ownerId']);
        $this->save($client, 'link', ['en' => 'Also removed appearance'], root: 'nav:footer', target: ['type' => 'managed', 'value' => $listing['id']]);
        $before = $client->request('GET', '/api/admin/pages?root=nav:footer')->toArray();
        $preview = $client->request('GET', '/api/admin/navigation/roots/nav:footer/removal')->toArray()['removal'];
        $body = array_intersect_key($preview, array_flip(['revision', 'treeRevision', 'usageRevision'])) + ['confirm' => true];
        $response = $client->request('POST', '/api/admin/navigation/roots/nav:footer/remove', ['json' => $body]);
        self::assertSame(422, $response->getStatusCode(), $response->getContent(false));
        self::assertSame($before, $client->request('GET', '/api/admin/pages?root=nav:footer')->toArray(), 'The original membership must be checked before removing children can empty it; appearances removed in the same root do not preserve it.');
        self::assertSame(200, $client->request('POST', '/api/admin/navigation/roots/nav:footer/remove', ['json' => $body + ['confirmMembershipRemoval' => true]])->getStatusCode());
        self::assertSame([], $client->request('GET', '/api/admin/pages?root=nav:footer')->toArray()['items']);
        self::assertSame(200, $client->request('GET', '/api/admin/blog/posts/' . $member['contentId'])->getStatusCode());
    }

    public function testRootRemovalWithoutSelectionConsentPromotesAnOutsideAppearanceAndPreservesMembers(): void
    {
        $client = $this->admin();
        $saved = $this->save($client, 'page', ['en' => 'Outside member'], content: $this->content('Outside member content'));
        $member = $this->page($saved, $saved['selectedId']);
        $saved = $this->save($client, 'listing', ['en' => 'Footer selection'], root: 'nav:footer', page: ['members' => [$member['id']]]);
        $listing = $this->page($saved, $saved['selectedId']);
        $reference = $this->save($client, 'link', ['en' => 'Outside listing appearance'], target: ['type' => 'managed', 'value' => $listing['id']]);
        $preview = $client->request('GET', '/api/admin/navigation/roots/nav:footer/removal')->toArray()['removal'];
        $body = array_intersect_key($preview, array_flip(['revision', 'treeRevision', 'usageRevision'])) + ['confirm' => true];
        self::assertSame(200, $client->request('POST', '/api/admin/navigation/roots/nav:footer/remove', ['json' => $body])->getStatusCode());
        $promoted = $this->page($client->request('GET', '/api/admin/pages')->toArray(), $reference['selectedId']);
        self::assertSame($listing['id'], $promoted['id']);
        self::assertSame([$member['id']], $promoted['members']);
    }

    public function testRemovingAMemberPagesLastAppearanceRequiresConsentForSurvivingSelections(): void
    {
        $client = $this->admin();

        foreach (['pages', 'navigation', 'root'] as $mode) {
            $saved = $this->save($client, 'page', ['en' => 'Incoming member ' . $mode], root: 'nav:footer', content: $this->content('Incoming content'));
            $member = $this->page($saved, $saved['selectedId']);
            $saved = $this->save($client, 'listing', ['en' => 'Surviving selection ' . $mode], page: ['members' => [$member['id']]]);
            $listing = $this->page($saved, $saved['selectedId']);
            $before = $client->request('GET', '/api/admin/pages?root=nav:footer')->toArray();
            $preview = $client->request('GET', '/api/admin/navigation/roots/nav:footer/removal')->toArray()['removal'];
            $body = array_intersect_key($preview, array_flip(['revision', 'treeRevision', 'usageRevision'])) + ['confirm' => true];
            $url = '/api/admin/' . $mode . '/' . $member['ownerId'] . '?root=nav:footer&revision=' . $before['revision'] . '&routesRevision=' . $before['routesRevision'] . '&confirm=true&confirmPaths=true';
            $response = 'root' === $mode ? $client->request('POST', '/api/admin/navigation/roots/nav:footer/remove', ['json' => $body]) : $client->request('DELETE', $url, ['headers' => ['Content-Type' => 'application/json']]);
            self::assertSame(422, $response->getStatusCode(), $response->getContent(false));
            self::assertSame($before, $client->request('GET', '/api/admin/pages?root=nav:footer')->toArray());
            $reference = $this->save($client, 'link', ['en' => 'Surviving member appearance ' . $mode], target: ['type' => 'managed', 'value' => $member['id']]);
            $before = $client->request('GET', '/api/admin/pages?root=nav:footer')->toArray();
            $preview = $client->request('GET', '/api/admin/navigation/roots/nav:footer/removal')->toArray()['removal'];
            $body = array_intersect_key($preview, array_flip(['revision', 'treeRevision', 'usageRevision'])) + ['confirm' => true];
            $url = '/api/admin/' . $mode . '/' . $member['ownerId'] . '?root=nav:footer&revision=' . $before['revision'] . '&routesRevision=' . $before['routesRevision'] . '&confirm=true&confirmPaths=true';
            $response = 'root' === $mode ? $client->request('POST', '/api/admin/navigation/roots/nav:footer/remove', ['json' => $body]) : $client->request('DELETE', $url, ['headers' => ['Content-Type' => 'application/json']]);
            self::assertSame('root' === $mode ? 200 : 204, $response->getStatusCode(), $response->getContent(false));
            $current = $client->request('GET', '/api/admin/pages')->toArray();
            self::assertSame([$member['id']], $this->page($current, $listing['ownerId'])['members']);
            self::assertSame($member['id'], $this->page($current, $reference['selectedId'])['id']);
            $url = '/api/admin/pages/' . $reference['selectedId'] . '?revision=' . $current['revision'] . '&routesRevision=' . $current['routesRevision'] . '&confirm=true&confirmPaths=true';
            self::assertSame(422, $client->request('DELETE', $url, ['headers' => ['Content-Type' => 'application/json']])->getStatusCode());
            self::assertSame(204, $client->request('DELETE', $url . '&confirmMembershipRemoval=true', ['headers' => ['Content-Type' => 'application/json']])->getStatusCode());
            self::assertSame([], $this->page($client->request('GET', '/api/admin/pages')->toArray(), $listing['ownerId'])['members']);
            self::assertSame(200, $client->request('GET', '/api/admin/blog/posts/' . $member['contentId'])->getStatusCode());
        }
    }

    /** @return iterable<string, array{string, string, bool}> */
    public static function kindTransitions(): iterable
    {
        foreach (['page', 'listing', 'group', 'link'] as $from) {
            foreach (['page', 'listing', 'group', 'link'] as $to) {
                yield $from . ' to ' . $to => [$from, $to, ('listing' === $from && 'listing' !== $to) || ('page' === $from && 'page' !== $to)];
            }
        }
    }

    #[DataProvider('kindTransitions')]
    public function testEveryKindTransitionGuardsOnlyActualSelectionLoss(string $from, string $to, bool $losesSelection): void
    {
        $client = $this->admin();
        $saved = $this->save($client, 'page', ['en' => 'Matrix member'], content: $this->content('Retained matrix member'));
        $member = $this->page($saved, $saved['selectedId']);
        $saved = $this->save($client, $from, ['en' => 'Matrix source'], page: ['members' => 'listing' === $from ? [$member['id']] : []], content: 'page' === $from ? $this->content('Retained source content') : null, target: 'link' === $from ? ['type' => 'page', 'value' => 'contact'] : null);
        $entryId = $saved['selectedId'];
        $source = \in_array($from, ['page', 'listing'], true) ? $this->page($saved, $entryId) : null;
        $incomingId = null;

        if ('page' === $from) {
            if (null === $source) {
                throw new \LogicException('A source Page must have a managed record.');
            }
            $incoming = $this->save($client, 'listing', ['en' => 'Matrix incoming'], page: ['members' => [$source['id']]]);
            $incomingId = $incoming['selectedId'];
        }
        $before = $client->request('GET', '/api/admin/pages')->toArray();
        $contentCount = (int) self::db()->fetchOne('SELECT COUNT(*) FROM blog_post');
        $body = $this->body($before, $to, ['en' => 'Matrix source'], page: null === $source ? [] : ['version' => $source['version']], content: 'page' === $to && 'page' !== $from ? $this->content('New matrix Page') : null, target: 'link' === $to ? ['type' => 'page', 'value' => 'contact'] : null);
        $body['confirmPaths'] = true;
        $body['confirmMembershipRemoval'] = false;

        if ($from !== $to) {
            unset($body['page']['members']); // The original Listing → Page regression omitted this member.
        }
        $response = $client->request('PUT', '/api/admin/pages/' . $entryId, ['json' => $body]);

        if ($losesSelection) {
            self::assertSame(422, $response->getStatusCode(), $response->getContent(false));
            self::assertContains(['field' => 'page', 'code' => 'membership_confirmation'], $response->toArray(false)['violations']);
            self::assertSame($before, $client->request('GET', '/api/admin/pages')->toArray());
            self::assertSame($contentCount, (int) self::db()->fetchOne('SELECT COUNT(*) FROM blog_post'), 'A rejected kind change rolls back new content as well as the original selections.');
            $body['confirmMembershipRemoval'] = true;
            $response = $client->request('PUT', '/api/admin/pages/' . $entryId, ['json' => $body]);
        }
        self::assertSame(200, $response->getStatusCode(), $response->getContent(false));
        $current = $response->toArray();

        if (\in_array($to, ['page', 'listing'], true)) {
            $after = $this->page($current, $entryId);
            self::assertSame($to, $after['kind']);
            self::assertSame([], $after['members'], 'Same-kind explicit selection edits remain usable; confirmed lossy kind changes apply the submitted selection.');
        } else {
            self::assertNotContains($entryId, array_column($current['pages'], 'ownerId'));
        }

        if (null !== $incomingId) {
            if (null === $source) {
                throw new \LogicException('An incoming selection must refer to a managed source Page.');
            }
            self::assertSame('page' === $to ? [$source['id']] : [], $this->page($current, $incomingId)['members']);
            self::assertSame(200, $client->request('GET', '/api/admin/blog/posts/' . $source['contentId'])->getStatusCode());
        }
        self::assertSame($member, $this->page($current, $member['ownerId']));
        self::assertSame(200, $client->request('GET', '/api/admin/blog/posts/' . $member['contentId'])->getStatusCode());
    }

    /** @return iterable<string, array{string, bool}> */
    public static function membershipPayloads(): iterable
    {
        foreach (['absent', 'empty', 'populated', 'null', 'string', 'object', 'empty-object', 'indexed-object', 'invalid-member', 'duplicate'] as $mode) {
            yield $mode => [$mode, \in_array($mode, ['absent', 'empty', 'populated'], true)];
        }
    }

    #[DataProvider('membershipPayloads')]
    public function testSameKindMembershipPresenceHasExplicitPreserveReplaceAndRejectSemantics(string $mode, bool $valid): void
    {
        $client = $this->admin();
        $saved = $this->save($client, 'page', ['en' => 'Original member'], content: $this->content('Original member content'));
        $original = $this->page($saved, $saved['selectedId']);
        $saved = $this->save($client, 'page', ['en' => 'Replacement member'], content: $this->content('Replacement member content'));
        $replacement = $this->page($saved, $saved['selectedId']);
        $saved = $this->save($client, 'listing', ['en' => 'Presence contract'], page: ['members' => [$original['id']]]);
        $listing = $this->page($saved, $saved['selectedId']);
        $before = $client->request('GET', '/api/admin/pages')->toArray();
        $body = $this->body($before, 'listing', ['en' => 'Presence contract'], page: ['version' => $listing['version']]);
        $body['confirmMembershipRemoval'] = false;
        unset($body['page']['members']);

        if ('absent' !== $mode) {
            $body['page']['members'] = match ($mode) {
                'empty'          => [],
                'populated'      => [$replacement['id'], $original['id']],
                'null'           => null,
                'string'         => 'not-an-array',
                'object'         => ['unexpected' => $original['id']],
                'empty-object'   => new \stdClass(),
                'indexed-object' => (object) [$original['id']],
                'invalid-member' => [42],
                'duplicate'      => [$original['id'], $original['id']],
                default          => throw new \LogicException('Unknown membership fixture.'),
            };
        }
        $response = $client->request('PUT', '/api/admin/pages/' . $listing['ownerId'], ['json' => $body]);
        self::assertSame($valid ? 200 : 422, $response->getStatusCode(), $response->getContent(false));

        if (!$valid) {
            self::assertSame($before, $client->request('GET', '/api/admin/pages')->toArray());

            return;
        }
        $expected = match ($mode) {
            'absent'    => [$original['id']],
            'empty'     => [],
            'populated' => [$replacement['id'], $original['id']],
            default     => throw new \LogicException('Unexpected successful invalid fixture.'),
        };
        self::assertSame($expected, $this->page($response->toArray(), $listing['ownerId'])['members']);
        self::assertSame($original, $this->page($response->toArray(), $original['ownerId']));
        self::assertSame($replacement, $this->page($response->toArray(), $replacement['ownerId']));
    }

    public function testNewListingRejectsNullAndDefaultsOmittedMembersToAnEmptySelection(): void
    {
        $client = $this->admin();
        $before = $client->request('GET', '/api/admin/pages')->toArray();
        $body = $this->body($before, 'listing', ['en' => 'New optional selection']);
        $body['page']['members'] = null;
        self::assertSame(422, $client->request('POST', '/api/admin/pages', ['json' => $body])->getStatusCode());
        self::assertSame($before, $client->request('GET', '/api/admin/pages')->toArray());
        unset($body['page']['members']);
        $response = $client->request('POST', '/api/admin/pages', ['json' => $body]);
        self::assertSame(200, $response->getStatusCode(), $response->getContent(false));
        $state = $response->toArray();
        self::assertSame([], $this->page($state, $state['selectedId'])['members']);
    }

    /** @return iterable<string, array{string}> */
    public static function omittedStoredFields(): iterable
    {
        foreach (['all', 'published', 'listing', 'parentId'] as $field) {
            yield $field => [$field];
        }
    }

    #[DataProvider('omittedStoredFields')]
    public function testPartialPublishedNewsUpdatePreservesEveryOmittedStoredFieldAndAvailability(string $omitted): void
    {
        [$client, $before, $listing, $member, $parent] = $this->publishedNewsFixture();
        $body = $this->partialListingBody($before, $listing);

        if ('all' !== $omitted) {
            $body['page'] += ['published' => true, 'listing' => 'news'];
            $body['parentId'] = $parent;

            if ('parentId' === $omitted) {
                unset($body['parentId']);
            } else {
                unset($body['page'][$omitted]);
            }
        }
        $body['labels'] = ['en' => 'Renamed newsroom'];
        $response = $client->request('PUT', '/api/admin/pages/' . $listing['ownerId'], ['json' => $body]);
        self::assertSame(200, $response->getStatusCode(), $response->getContent(false));
        $after = $response->toArray();
        $saved = $this->page($after, $listing['ownerId']);
        self::assertTrue($saved['published']);
        self::assertSame('news', $saved['listing']);
        self::assertSame($listing['members'], $saved['members']);
        self::assertSame($listing['slugs'], $saved['slugs']);
        self::assertSame($listing['id'], $saved['id']);
        self::assertSame($member, $this->page($after, $member['ownerId']));
        self::assertSame($parent, array_find($after['items'], static fn (array $row): bool => $row['id'] === $listing['ownerId'])['parentId']);
        $public = $client->request('GET', '/api/pages/en/news-wire');
        self::assertSame(200, $public->getStatusCode());
        self::assertSame('news', $public->toArray()['listing']);
        self::assertSame(1, $public->toArray()['total']);
        self::assertSame($member['id'], $public->toArray()['items'][0]['pageId']);
    }

    public function testExplicitListingPublicationAndParentChangesKeepTheirIntentionalMeaning(): void
    {
        [$client, $before, $listing] = $this->publishedNewsFixture();
        $body = $this->partialListingBody($before, $listing);
        $body['page']['published'] = false;
        $body['page']['listing'] = 'blog';
        $body['parentId'] = null;
        $response = $client->request('PUT', '/api/admin/pages/' . $listing['ownerId'], ['json' => $body]);
        self::assertSame(200, $response->getStatusCode(), $response->getContent(false));
        $after = $response->toArray();
        $saved = $this->page($after, $listing['ownerId']);
        self::assertFalse($saved['published']);
        self::assertSame('blog', $saved['listing']);
        self::assertSame($listing['members'], $saved['members']);
        self::assertNull(array_find($after['items'], static fn (array $row): bool => $row['id'] === $listing['ownerId'])['parentId']);
        self::assertSame(404, $client->request('GET', '/api/pages/en/news-wire')->getStatusCode());
        $body = $this->partialListingBody($after, $saved);
        $body['page']['published'] = true;
        self::assertSame(200, $client->request('PUT', '/api/admin/pages/' . $listing['ownerId'], ['json' => $body])->getStatusCode());
        $public = $client->request('GET', '/api/pages/en/news-wire');
        self::assertSame(200, $public->getStatusCode());
        self::assertSame('blog', $public->toArray()['listing']);
        self::assertSame(1, $public->toArray()['total']);
    }

    /** @return iterable<string, array{string, mixed}> */
    public static function invalidOptionalFields(): iterable
    {
        foreach (['published' => [null, 0, 1, 'false', [], new \stdClass()], 'listing' => [null, false, 0, '', 'unknown', [], new \stdClass()], 'contentMode' => [null, false, 0, '', 'unknown', [], new \stdClass()], 'contentId' => [null, 42, '', []], 'sourcePageId' => [null, 42, '', []], 'id' => [null, 42, ''], 'version' => [null, false, '1', 1.5], 'parentId' => [false, 42, [], new \stdClass()]] as $field => $values) {
            foreach ($values as $index => $value) {
                yield $field . '-' . $index => [$field, $value];
            }
        }

        foreach (['confirmPaths', 'confirmMembershipRemoval'] as $field) {
            foreach ([null, 1, 'true', [], new \stdClass()] as $index => $value) {
                yield $field . '-' . $index => [$field, $value];
            }
        }
    }

    #[DataProvider('invalidOptionalFields')]
    public function testInvalidSuppliedOptionalFieldsRejectTheWholeOriginalState(string $field, mixed $value): void
    {
        [$client, $before, $listing] = $this->publishedNewsFixture();
        $body = $this->partialListingBody($before, $listing);
        $body['labels'] = ['en' => 'This edit must roll back'];

        if (\in_array($field, ['parentId', 'confirmPaths', 'confirmMembershipRemoval'], true)) {
            $body[$field] = $value;
        } else {
            $body['page'][$field] = $value;
        }
        $response = $client->request('PUT', '/api/admin/pages/' . $listing['ownerId'], ['json' => $body]);
        self::assertSame(422, $response->getStatusCode(), $response->getContent(false));
        self::assertSame($before, $client->request('GET', '/api/admin/pages')->toArray());
        self::assertSame(200, $client->request('GET', '/api/pages/en/news-wire')->getStatusCode());
    }

    public function testCreationDefaultsAndExistingPageContentSurviveOmittedOptionalFields(): void
    {
        $client = $this->admin();
        $before = $client->request('GET', '/api/admin/pages')->toArray();
        $body = ['revision' => $before['revision'], 'routesRevision' => $before['routesRevision'], 'kind' => 'page', 'labels' => ['en' => 'Content binding'], 'visible' => true, 'newTab' => false, 'page' => ['slugs' => ['en' => ['slug' => 'content-binding', 'automatic' => false]]], 'content' => $this->content('Keep this content')];
        $response = $client->request('POST', '/api/admin/pages', ['json' => $body]);
        self::assertSame(200, $response->getStatusCode(), $response->getContent(false));
        $before = $response->toArray();
        $page = $this->page($before, $before['selectedId']);
        self::assertFalse($page['published']);
        self::assertSame('blog', $page['listing']);
        self::assertSame([], $page['members']);
        self::assertNull(array_find($before['items'], static fn (array $row): bool => $row['id'] === $page['ownerId'])['parentId']);
        $content = $client->request('GET', '/api/admin/blog/posts/' . $page['contentId'])->toArray();
        $body = $this->partialListingBody($before, $page);
        $body['kind'] = 'page';
        $body['labels'] = ['en' => 'Renamed content binding'];
        $response = $client->request('PUT', '/api/admin/pages/' . $page['ownerId'], ['json' => $body]);
        self::assertSame(200, $response->getStatusCode(), $response->getContent(false));
        $saved = $this->page($response->toArray(), $page['ownerId']);
        self::assertSame($page['contentId'], $saved['contentId']);
        self::assertSame($page['id'], $saved['id']);
        self::assertSame($content, $client->request('GET', '/api/admin/blog/posts/' . $page['contentId'])->toArray());
    }

    public function testSavingAnExistingPlacementDoesNotReorderItsSiblings(): void
    {
        $client = $this->admin();
        $first = $this->save($client, 'group', ['en' => 'First']);
        $id = $first['selectedId'];
        $second = $this->save($client, 'group', ['en' => 'Second']);
        $order = array_column($second['items'], 'id');
        $saved = $this->save($client, 'group', ['en' => 'Renamed first'], id: $id);
        self::assertSame($order, array_column($saved['items'], 'id'));
        self::assertSame([], self::getContainer()->get(Trees::class)->check('nav:main'));
    }

    public function testPagesNavigationRootRemovalAndContentWritesShareTheDurableFence(): void
    {
        $client = $this->admin();
        $revision = static fn (): int => (int) self::db()->fetchOne('SELECT revision FROM managed_page_catalog WHERE id = 1');
        $before = $revision();
        $state = $this->save($client, 'page', ['en' => 'Guarded content'], content: $this->content('Guarded content'));
        $page = $this->page($state, $state['selectedId']);
        self::assertGreaterThan($before, $revision(), 'Nested content and placement writes advance their shared durable fence.');
        $before = $revision();
        $body = $this->body($state, 'page', ['en' => 'Rejected replacement'], page: ['version' => $page['version'] + 1]);
        self::assertSame(409, $client->request('PUT', '/api/admin/pages/' . $page['ownerId'], ['json' => $body])->getStatusCode());
        self::assertSame($before, $revision(), 'Rejected consumer writes roll back the concurrency token too.');
        self::assertSame($page, $this->page($client->request('GET', '/api/admin/pages')->toArray(), $page['ownerId']));

        $before = $revision();
        $response = $client->request('POST', '/api/admin/navigation', ['json' => ['revision' => $state['revision'], 'labels' => ['en' => 'Guarded reference'], 'target' => ['type' => 'page', 'value' => 'contact'], 'visible' => true, 'newTab' => false]]);
        self::assertSame(200, $response->getStatusCode(), $response->getContent(false));
        self::assertGreaterThan($before, $revision(), 'Structure-only navigation writes participate even without a Page save.');

        $preview = $client->request('GET', '/api/admin/navigation/roots/nav:footer/removal')->toArray()['removal'];
        $before = $revision();
        $response = $client->request('POST', '/api/admin/navigation/roots/nav:footer/remove', ['json' => array_intersect_key($preview, array_flip(['revision', 'treeRevision', 'usageRevision'])) + ['confirm' => true]]);
        self::assertSame(200, $response->getStatusCode(), $response->getContent(false));
        self::assertGreaterThan($before, $revision(), 'Root clear/removal participates before promotions or deletions.');

        $before = $revision();
        self::assertSame(200, $client->request('POST', '/api/admin/blog/posts/' . $page['contentId'] . '/publish', ['json' => new \stdClass()])->getStatusCode());
        self::assertGreaterThan($before, $revision(), 'Publication participates even when no placement metadata changes.');
        $version = $client->request('GET', '/api/admin/blog/posts/' . $page['contentId'])->toArray()['version'];
        self::assertSame(200, $client->request('POST', '/api/admin/blog/posts/' . $page['contentId'] . '/trash', ['json' => ['version' => $version]])->getStatusCode());
        $before = $revision();
        self::assertSame(204, $client->request('DELETE', '/api/admin/blog/posts/' . $page['contentId'], ['headers' => ['Content-Type' => 'application/json']])->getStatusCode());
        self::assertGreaterThan($before, $revision(), 'Content deletion and detachment share the write transaction.');
        self::assertNull($this->page($client->request('GET', '/api/admin/pages')->toArray(), $page['ownerId'])['contentId']);
    }

    /** @return array{Client, array<string, mixed>, array<string, mixed>, array<string, mixed>, string} */
    private function publishedNewsFixture(): array
    {
        $client = $this->admin();
        $group = $this->save($client, 'group', ['en' => 'Newsroom']);
        $parent = $group['selectedId'];
        $created = $this->save($client, 'page', ['en' => 'Selected story'], content: $this->content('Selected story'));
        $member = $this->page($created, $created['selectedId']);
        self::assertSame(200, $client->request('POST', '/api/admin/blog/posts/' . $member['contentId'] . '/publish', ['json' => new \stdClass()])->getStatusCode());
        $created = $this->save($client, 'listing', ['en' => 'News'], $parent, page: ['published' => true, 'listing' => 'news', 'members' => [$member['id']], 'slugs' => ['en' => ['slug' => 'news-wire', 'automatic' => false]]]);
        $before = $client->request('GET', '/api/admin/pages')->toArray();

        return [$client, $before, $this->page($before, $created['selectedId']), $this->page($before, $member['ownerId']), $parent];
    }

    /** Deliberately bypass the full-form helper: omission is the contract under test.
     * @param array<string, mixed> $state
     * @param array<string, mixed> $listing
     *
     * @return array<string, mixed> */
    private function partialListingBody(array $state, array $listing): array
    {
        return ['revision' => $state['revision'], 'routesRevision' => $state['routesRevision'], 'kind' => 'listing', 'labels' => $listing['labels'], 'visible' => true, 'newTab' => false, 'page' => ['version' => $listing['version'], 'slugs' => $listing['slugs']]];
    }

    private function admin(): Client
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json', 'Origin' => 'http://localhost']]);
        self::getContainer()->get(SettingsSeeder::class)->seed();
        self::signInAs($client, self::staff('pages-admin@example.org'));

        return $client;
    }

    /** @param array<string, string> $labels
     * @param array<string, mixed>                    $page
     * @param array<string, mixed>|null               $content
     * @param array{type: string, value: string}|null $target
     *
     * @return array<string, mixed> */
    private function save(Client $client, string $kind, array $labels, ?string $parent = null, string $root = 'nav:main', array $page = [], ?array $content = null, ?array $target = null, ?string $id = null): array
    {
        $state = $client->request('GET', '/api/admin/pages?root=' . $root)->toArray();
        $body = $this->body($state, $kind, $labels, $parent, $page, $content, $target);

        if ('group' === $kind && null === $id) {
            // The pre-#934 expectations are the explicit "Off" exception on creation; an update never sends an address.
            $body['address'] = ['enabled' => false];
        }
        $response = $client->request(null === $id ? 'POST' : 'PUT', '/api/admin/pages' . (null === $id ? '' : '/' . $id) . '?root=' . $root, ['json' => $body]);
        self::assertSame(200, $response->getStatusCode(), $response->getContent(false));

        return $response->toArray();
    }

    /** @param array<string, mixed> $state
     * @param array<string, string>                   $labels
     * @param array<string, mixed>                    $page
     * @param array<string, mixed>|null               $content
     * @param array{type: string, value: string}|null $target
     *
     * @return array<string, mixed> */
    private function body(array $state, string $kind, array $labels, ?string $parent = null, array $page = [], ?array $content = null, ?array $target = null): array
    {
        $slugs = [];

        foreach ($labels as $locale => $label) {
            $slugs[$locale] = ['slug' => 'automatic', 'automatic' => true];
        }

        return ['revision' => $state['revision'], 'routesRevision' => $state['routesRevision'], 'kind' => $kind, 'labels' => $labels, 'parentId' => $parent, 'visible' => true, 'newTab' => false, 'page' => $page + ['slugs' => $slugs, 'members' => [], 'published' => false, 'listing' => 'blog'], ...(null !== $content ? ['content' => $content] : []), ...(null !== $target ? ['target' => $target] : [])];
    }

    /** @param array<string, mixed> $state
     * @return array<string, mixed> */
    private function page(array $state, mixed $owner): array
    {
        /** @var list<array<string, mixed>> $pages */
        $pages = $state['pages'];

        return array_first(array_filter($pages, static fn (array $page): bool => $page['ownerId'] === $owner)) ?? throw new \LogicException('Missing Page.');
    }

    /** @return array<string, mixed> */
    private function content(string $title): array
    {
        return ['status' => 'draft', 'publishedAt' => null, 'categoryIds' => [], 'tagIds' => [], 'teaserMediaId' => null, 'translations' => array_map(static fn (string $locale): array => ['locale' => $locale, 'title' => $title, 'slug' => 'content-' . Uuid::v7()->toRfc4122(), 'excerpt' => 'A real editorial teaser.', 'bodyMarkdown' => 'Real article body.', 'seoTitle' => null, 'metaDescription' => null, 'noindex' => false, 'nofollow' => false], ['en', 'de'])];
    }

    /** The violation names the conflicting entry: its path (the segment, or the first segment of a nested path) and its id. @param mixed $violations */
    private function assertNamedCollision(mixed $violations, string $path): void
    {
        self::assertIsArray($violations);
        self::assertCount(1, $violations);
        self::assertSame(['field', 'code', 'path', 'id'], array_keys($violations[0]));
        self::assertSame('slugs', $violations[0]['field']);
        self::assertSame('route_collision', $violations[0]['code']);
        self::assertSame($path, $violations[0]['path']);
        self::assertMatchesRegularExpression('/^[0-9a-f-]{36}$/', $violations[0]['id']);
    }
}
