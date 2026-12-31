<?php

declare(strict_types=1);

namespace App\Tests\Functional\Site;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Blog\Application\BlogRepository;
use App\Core\Blog\Application\ReadBlog;
use App\Core\Blog\Application\WriteBlog;
use App\Core\Blog\Infrastructure\EditorialPageContent;
use App\Core\Identity\Domain\Profile;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\SiteLanguages;
use App\Core\Site\Application\ReadPages;
use App\Core\Site\Application\SiteRepository;
use App\Core\Site\Application\StructureEntries;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\StaffAccounts;
use PHPUnit\Framework\Attributes\TestWith;
use Symfony\Component\Uid\Uuid;
use Symfony\Contracts\HttpClient\ResponseInterface;

/** #934 backend contract: Group address, Listing sub-listings, the Content index and placements from content. */
final class PagesStructureContentTest extends ApiTestCase
{
    use StaffAccounts;
    private const array JSON = ['headers' => ['Content-Type' => 'application/json']];
    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    public function testGroupNameInTheAddressIsOnByDefaultFollowsTheLabelAndHasARestoreToAutomatic(): void
    {
        $client = $this->admin();
        $group = $this->save($client, 'group', ['en' => 'News', 'de' => 'Nachrichten']);
        $item = $this->item($group, $group['selectedId']);
        self::assertTrue($item['address']['enabled']);
        self::assertSame('redirect_first_child', $item['address']['mode']);
        self::assertSame('first_level', $item['address']['depth']);
        self::assertSame('/de/nachrichten', $item['address']['paths']['de']);
        $page = $this->placed($client, 'Top story', $group['selectedId'], true);
        self::assertSame('nachrichten/top-story', $page['paths']['de']);
        self::assertSame('news/top-story', $page['paths']['en']);

        // The public menu links a Group that uses its name in the address (#972); one without an address stays URL-less.
        $menu = $client->request('GET', '/api/navigation')->toArray()['items'][0];
        self::assertTrue($menu['group']);
        self::assertSame('/de/nachrichten', $menu['paths']['de']);
        self::assertSame('/en/news', $menu['paths']['en']);

        // The label drives the automatic slug, and moving published addresses needs the explicit confirmation.
        $rename = $this->put($client, $group['selectedId'], 'group', ['en' => 'Headlines', 'de' => 'Schlagzeilen']);
        self::assertSame(422, $rename->getStatusCode());
        self::assertStringContainsString('route_confirmation', $rename->getContent(false));
        $renamed = $this->put($client, $group['selectedId'], 'group', ['en' => 'Headlines', 'de' => 'Schlagzeilen'], confirm: true);
        self::assertSame(200, $renamed->getStatusCode(), $renamed->getContent(false));
        self::assertSame('schlagzeilen/top-story', $this->pageOf($renamed->toArray(), $page['id'])['paths']['de']);

        // A manual slug survives a rename until the operator restores automatic.
        $manual = ['slugs' => ['en' => ['slug' => 'latest', 'automatic' => false], 'de' => ['slug' => 'neues', 'automatic' => false]]];
        $this->put($client, $group['selectedId'], 'group', ['en' => 'Headlines', 'de' => 'Schlagzeilen'], address: $manual, confirm: true);
        $again = $this->put($client, $group['selectedId'], 'group', ['en' => 'Dispatches', 'de' => 'Meldungen'], confirm: false);
        self::assertSame(200, $again->getStatusCode(), 'A renamed label does not move the address while the slug is manual.');
        self::assertSame('neues/top-story', $this->pageOf($again->toArray(), $page['id'])['paths']['de']);
        $restored = $this->put($client, $group['selectedId'], 'group', ['en' => 'Dispatches', 'de' => 'Meldungen'], address: ['slugs' => ['en' => ['automatic' => true], 'de' => ['automatic' => true]]], confirm: true);
        self::assertSame('meldungen/top-story', $this->pageOf($restored->toArray(), $page['id'])['paths']['de']);
    }

    public function testRenamingAGroupKeepsItsChildrensOldFullPaths(): void
    {
        $client = $this->admin();
        $group = $this->save($client, 'group', ['en' => 'Parent', 'de' => 'Eltern']);
        $child = $this->placed($client, 'Child', $group['selectedId'], true);
        $changed = $this->put($client, $group['selectedId'], 'group', ['en' => 'Renamed', 'de' => 'Neu'], confirm: true);
        self::assertSame(200, $changed->getStatusCode(), $changed->getContent(false));
        $current = $this->pageOf($changed->toArray(), $child['id']);

        foreach ($child['paths'] as $locale => $path) {
            self::assertSame('/' . $locale . '/' . $current['paths'][$locale], $client->request('GET', '/api/pages/' . $locale . '/' . $path)->toArray()['redirectTo']);
        }
    }

    public function testToggleOffRestoresTheLegacyAddressesOnlyAfterConfirmationAndReservedOrCollidingSlugsAreRefused(): void
    {
        $client = $this->admin();
        $group = $this->save($client, 'group', ['en' => 'Magazine', 'de' => 'Magazin']);
        $page = $this->placed($client, 'Article', $group['selectedId'], true);
        self::assertSame('magazin/article', $page['paths']['de']);
        self::assertSame(422, $this->put($client, $group['selectedId'], 'group', ['en' => 'Magazine', 'de' => 'Magazin'], address: ['enabled' => false])->getStatusCode());
        $off = $this->put($client, $group['selectedId'], 'group', ['en' => 'Magazine', 'de' => 'Magazin'], address: ['enabled' => false], confirm: true);
        self::assertSame('article', $this->pageOf($off->toArray(), $page['id'])['paths']['de']);
        self::assertSame(404, $client->request('GET', '/api/pages/de/magazin')->getStatusCode());
        self::assertSame(200, $client->request('GET', '/api/pages/de/article')->getStatusCode());

        $reserved = $this->put($client, $group['selectedId'], 'group', ['en' => 'Magazine', 'de' => 'Magazin'], address: ['enabled' => true, 'slugs' => ['en' => ['slug' => 'admin', 'automatic' => false], 'de' => ['slug' => 'api', 'automatic' => false]]], confirm: true);
        self::assertSame(422, $reserved->getStatusCode());
        self::assertStringContainsString('route_collision', $reserved->getContent(false));
        $state = $client->request('GET', '/api/admin/pages')->toArray();
        $clash = $client->request('POST', '/api/admin/pages', ['json' => $this->body($state, 'group', ['en' => 'Article', 'de' => 'Article'], null)]);
        self::assertSame(422, $clash->getStatusCode(), 'An addressed Group at /article beside the Page /article collides.');
        self::assertStringContainsString('route_collision', $clash->getContent(false));
    }

    public function testGroupAddressRedirectsToTheFirstVisiblePublishedChildAndIsNotFoundWithoutOne(): void
    {
        $client = $this->admin();
        $group = $this->save($client, 'group', ['en' => 'Guides', 'de' => 'Anleitungen']);
        $first = $this->placed($client, 'First guide', $group['selectedId'], false);
        self::assertSame(404, $client->request('GET', '/api/pages/de/anleitungen')->getStatusCode(), 'A draft child is no target.');
        $this->placed($client, 'Second guide', $group['selectedId'], true);
        $public = $client->request('GET', '/api/pages/de/anleitungen');
        self::assertSame(200, $public->getStatusCode());
        self::assertSame('/de/anleitungen/second-guide', $public->toArray()['redirectTo']);
        self::assertSame('group', $public->toArray()['kind']);
        $this->publish($client, $first);
        self::assertSame('/de/anleitungen/first-guide', $client->request('GET', '/api/pages/de/anleitungen')->toArray()['redirectTo']);

        // Hiding the first child in the menu skips it.
        $hidden = $this->put($client, $first['ownerId'], 'page', ['en' => 'First guide', 'de' => 'First guide'], page: ['version' => $first['version']], visible: false);
        self::assertSame(200, $hidden->getStatusCode(), $hidden->getContent(false));
        self::assertSame('/de/anleitungen/second-guide', $client->request('GET', '/api/pages/de/anleitungen')->toArray()['redirectTo']);
    }

    public function testOverviewModeListsPublishedDescendantsInTreeOrderFirstLevelOrAllLevelsWithPagination(): void
    {
        $client = $this->admin();
        $group = $this->save($client, 'group', ['en' => 'Library', 'de' => 'Bibliothek'], page: ['address' => ['mode' => 'overview']]);
        $a = $this->placed($client, 'Alpha', $group['selectedId'], true);
        $b = $this->placed($client, 'Beta', $group['selectedId'], true);
        $this->placed($client, 'Gamma', $b['ownerId'], true);
        $this->placed($client, 'Delta draft', $group['selectedId'], false);
        $one = $client->request('GET', '/api/pages/de/bibliothek');
        self::assertSame(200, $one->getStatusCode());
        $view = $one->toArray();
        self::assertSame('overview', $view['mode']);
        self::assertSame(['Alpha', 'Beta'], array_column($view['items'], 'title'));
        self::assertSame(['/de/bibliothek/alpha', '/de/bibliothek/beta'], array_column($view['items'], 'path'));
        self::assertSame('A real editorial teaser.', $view['items'][0]['teaser']);
        self::assertSame([2, 1, 1], [$view['total'], $view['page'], $view['pages']]);
        // The card fields are an allowlist: no asset id or internal field leaks through the teaser image.
        $keys = array_keys($view['items'][0]);
        sort($keys);
        self::assertSame(['id', 'kind', 'path', 'teaser', 'teaserMedia', 'title'], $keys);
        self::assertNull($view['items'][0]['teaserMedia']);
        // A Page lists its published subpages as cards; a leaf and a Group carry none.
        $parent = $client->request('GET', '/api/pages/de/bibliothek/beta')->toArray();
        self::assertSame(['Gamma'], array_column($parent['children'], 'title'));
        self::assertSame(['/de/bibliothek/beta/gamma'], array_column($parent['children'], 'path'));
        self::assertSame([], $client->request('GET', '/api/pages/de/bibliothek/alpha')->toArray()['children']);
        self::assertSame([], $view['children']);
        self::assertSame(404, $client->request('GET', '/api/pages/de/bibliothek?page=2')->getStatusCode());

        // Mode and depth never change a published address, so no confirmation is needed.
        $deep = $this->put($client, $group['selectedId'], 'group', ['en' => 'Library', 'de' => 'Bibliothek'], address: ['mode' => 'overview', 'depth' => 'all_levels']);
        self::assertSame(200, $deep->getStatusCode(), $deep->getContent(false));
        $all = $client->request('GET', '/api/pages/de/bibliothek')->toArray();
        self::assertSame(['Alpha', 'Beta', 'Gamma'], array_column($all['items'], 'title'));
        self::assertSame('/de/bibliothek/beta/gamma', $all['items'][2]['path']);
        self::assertSame($a['id'], $this->pageOf($client->request('GET', '/api/admin/pages')->toArray(), $a['id'])['id']);
        $crumbs = $client->request('GET', '/api/pages/de/bibliothek/beta/gamma')->toArray()['breadcrumbs'];
        self::assertSame(['/de/bibliothek', '/de/bibliothek/beta', '/de/bibliothek/beta/gamma'], array_column($crumbs, 'path'));
    }

    public function testListingIncludesPostsOfSubListingsByDefaultAndHonorsTheOptionOff(): void
    {
        $client = $this->admin();
        $x = $this->placed($client, 'Post x', null, true);
        $y = $this->placed($client, 'Post y', null, true);
        $parent = $this->save($client, 'listing', ['en' => 'Press', 'de' => 'Presse'], page: ['published' => true, 'members' => [$x['id']]]);
        $sub = $this->save($client, 'listing', ['en' => 'Archive', 'de' => 'Archiv'], $parent['selectedId'], page: ['published' => true, 'members' => [$y['id']]]);
        self::assertTrue($this->pageOf($sub, $this->entryPage($sub, $sub['selectedId']))['includeSubListings']);
        $items = $client->request('GET', '/api/pages/de/presse')->toArray();
        self::assertSame(2, $items['total'], 'Sub-listing posts are included by default.');
        $pageRow = $this->entryPage($parent, $parent['selectedId']);
        $listing = $this->pageOf($client->request('GET', '/api/admin/pages')->toArray(), $pageRow);
        $off = $this->put($client, $parent['selectedId'], 'listing', ['en' => 'Press', 'de' => 'Presse'], page: ['id' => $listing['id'], 'version' => $listing['version'], 'includeSubListings' => false, 'published' => true]);
        self::assertSame(200, $off->getStatusCode(), $off->getContent(false));
        self::assertSame(1, $client->request('GET', '/api/pages/de/presse')->toArray()['total']);
        self::assertSame(1, $client->request('GET', '/api/pages/de/presse/archiv')->toArray()['total']);
    }

    public function testContentIndexSearchesAllLanguagesServerSideSortsFiltersAndShowsPlacements(): void
    {
        $client = $this->admin();
        $group = $this->save($client, 'group', ['en' => 'Hub', 'de' => 'Zentrale']);
        $placed = $this->placed($client, 'Berta page', $group['selectedId'], true, ['de' => 'Ein Zeppelin schwebt ueber Dormagen.']);
        $loose = $this->unplaced($client, 'Anton note', ['en' => 'Plain english words.', 'de' => 'Anderer Text.'], 'Teaser about quokka.');
        $list = $client->request('GET', '/api/admin/content')->toArray();
        self::assertSame(2, $list['total']);
        self::assertSame($loose, $list['items'][0]['id'], 'Default order is changed descending.');
        $byBody = $client->request('GET', '/api/admin/content?search=ZEPPELIN')->toArray();
        self::assertSame([$placed['contentId']], array_column($byBody['items'], 'id'), 'The German body is found regardless of case.');
        self::assertSame([$loose], array_column($client->request('GET', '/api/admin/content?search=quokka')->toArray()['items'], 'id'), 'The teaser is searched.');
        self::assertSame([$loose], array_column($client->request('GET', '/api/admin/content?search=anton')->toArray()['items'], 'id'));
        self::assertSame([], $client->request('GET', '/api/admin/content?search=nothing-like-this')->toArray()['items']);
        self::assertSame([$loose, $placed['contentId']], array_column($client->request('GET', '/api/admin/content?sort=title&direction=asc')->toArray()['items'], 'id'));
        self::assertSame([$placed['contentId'], $loose], array_column($client->request('GET', '/api/admin/content?sort=title&direction=desc')->toArray()['items'], 'id'));
        self::assertSame([$loose], array_column($client->request('GET', '/api/admin/content?notPlaced=true')->toArray()['items'], 'id'));
        self::assertSame([$placed['contentId']], array_column($client->request('GET', '/api/admin/content?status=published')->toArray()['items'], 'id'));
        self::assertSame([$loose], array_column($client->request('GET', '/api/admin/content?status=draft')->toArray()['items'], 'id'));
        self::assertCount(2, $client->request('GET', '/api/admin/content?language=de&sort=languages&direction=asc')->toArray()['items']);
        self::assertSame([], $client->request('GET', '/api/admin/content?language=fr')->toArray()['items']);
        self::assertSame(2, $client->request('GET', '/api/admin/content?pageSize=1')->toArray()['pages']);
        $row = array_first(array_filter($byBody['items'], static fn (array $item): bool => $item['id'] === $placed['contentId']));
        self::assertSame(['de', 'en'], array_column($row['languages'], 'locale'));
        self::assertSame('published', $row['publicationState']);
        self::assertSame('/de/zentrale/berta-page', $row['placements'][0]['urls']['de']);
        self::assertSame(['Hub', 'Berta page'], array_column(array_column($row['placements'][0]['path'], 'labels'), 'en'));

        foreach (['search=' . str_repeat('x', 101), 'status=bogus', 'language=xx', 'sort=body', 'direction=up', 'page=0', 'pageSize=101'] as $bad) {
            self::assertSame(422, $client->request('GET', '/api/admin/content?' . $bad)->getStatusCode(), $bad);
        }
    }

    public function testPlacementsAddAndRemoveUseTheStructureTransactionWithRevisionsAndConfirmations(): void
    {
        $client = $this->admin();
        $group = $this->save($client, 'group', ['en' => 'Station', 'de' => 'Station']);
        $content = $this->unplaced($client, 'Platform news', ['en' => 'Body.', 'de' => 'Inhalt.'], 'Teaser.');
        $state = $client->request('GET', '/api/admin/pages')->toArray();
        $stale = ['revision' => $state['revision'], 'routesRevision' => $state['routesRevision'], 'parentId' => $group['selectedId']];
        $added = $client->request('POST', '/api/admin/content/' . $content . '/placements', ['json' => $stale]);
        self::assertSame(200, $added->getStatusCode(), $added->getContent(false));
        $entryId = $added->toArray()['selectedId'];
        self::assertSame($content, $this->pageOf($added->toArray(), $entryId)['contentId']);
        $saved = $client->request('GET', '/api/admin/blog/posts/' . $content)->toArray();
        $slug = array_first(array_filter($saved['translations'], static fn (array $row): bool => 'en' === $row['locale']))['slug'];
        self::assertSame('station/' . $slug, $this->pageOf($added->toArray(), $entryId)['paths']['en']);
        self::assertSame(409, $client->request('POST', '/api/admin/content/' . $content . '/placements', ['json' => $stale])->getStatusCode(), 'A stale revision never places twice.');

        $second = $client->request('GET', '/api/admin/pages?root=nav:footer')->toArray();
        $footer = $client->request('POST', '/api/admin/content/' . $content . '/placements?root=nav:footer', ['json' => ['revision' => $second['revision'], 'routesRevision' => $second['routesRevision']]]);
        self::assertSame(200, $footer->getStatusCode(), $footer->getContent(false));
        self::assertCount(1, $footer->toArray()['pages'], 'The footer appearance is an extra placement of the same Page identity, not a copy.');
        $item = $client->request('GET', '/api/admin/content?search=platform')->toArray()['items'][0];
        self::assertCount(2, $item['placements']);
        self::assertSame(['nav:main', 'nav:footer'], array_column($item['placements'], 'root'));

        $current = $client->request('GET', '/api/admin/pages?root=nav:footer')->toArray();
        $footerEntry = $item['placements'][1]['entryId'];
        $wrong = $this->removal($client, $this->unplaced($client, 'Other note', ['en' => 'x.', 'de' => 'y.'], 't'), $footerEntry, $current, 'nav:footer');
        self::assertSame(404, $wrong, 'An entry of another content is never removed through this content.');
        self::assertSame(204, $this->removal($client, $content, $footerEntry, $current, 'nav:footer'));
        $mainState = $client->request('GET', '/api/admin/pages')->toArray();
        self::assertSame(409, $this->removal($client, $content, $item['placements'][0]['entryId'], ['revision' => $mainState['revision'] + 1, 'routesRevision' => $mainState['routesRevision']]));
        self::assertSame(204, $this->removal($client, $content, $item['placements'][0]['entryId'], $mainState, 'nav:main', true));
        self::assertSame(200, $client->request('GET', '/api/admin/blog/posts/' . $content)->getStatusCode(), 'Removing the last placement never deletes content.');
        self::assertContains($content, array_column($client->request('GET', '/api/admin/content?notPlaced=true')->toArray()['items'], 'id'));
    }

    public function testPlacementUsesSavedContentSlugsInEveryLanguageForPreviewAndPublicRoutes(): void
    {
        $client = $this->admin();
        $body = $this->content('Title must not become the address');
        $body['kind'] = 'page';
        $body['translations'] = [];

        foreach (['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'] as $locale) {
            $body['translations'][] = ['locale' => $locale, 'title' => 'Title must not become the address', 'slug' => 'hand-edited-' . $locale, 'excerpt' => 'A real editorial teaser.', 'bodyMarkdown' => 'Real article body.', 'seoTitle' => null, 'metaDescription' => null, 'noindex' => false, 'nofollow' => false];
        }
        $created = $client->request('POST', '/api/admin/blog/posts', ['json' => $body]);
        self::assertSame(201, $created->getStatusCode(), $created->getContent(false));
        $id = $created->toArray()['id'];
        $labels = $slugs = [];

        foreach ($body['translations'] as $row) {
            $labels[$row['locale']] = $row['title'];
            $slugs[$row['locale']] = ['slug' => $row['slug'], 'automatic' => false];
        }
        $preview = $client->request('POST', '/api/admin/pages/preview', ['json' => ['labels' => $labels, 'slugs' => $slugs, 'parentId' => null]]);
        self::assertSame(200, $preview->getStatusCode(), $preview->getContent(false));
        $state = $client->request('GET', '/api/admin/pages')->toArray();
        $placed = $client->request('POST', '/api/admin/content/' . $id . '/placements', ['json' => ['revision' => $state['revision'], 'routesRevision' => $state['routesRevision']]]);
        self::assertSame(200, $placed->getStatusCode(), $placed->getContent(false));
        $page = $this->pageOf($placed->toArray(), $placed->toArray()['selectedId']);
        ksort($slugs);
        self::assertSame($slugs, $page['slugs']);
        $this->publish($client, $page);
        $item = $client->request('GET', '/api/admin/content/' . $id)->toArray();

        foreach (array_keys($labels) as $locale) {
            $path = '/' . $locale . '/hand-edited-' . $locale;
            self::assertSame('hand-edited-' . $locale, $page['paths'][$locale]);
            self::assertSame($path, $preview->toArray()['paths'][$locale]);
            self::assertSame($path, $item['placements'][0]['urls'][$locale]);
            self::assertSame(200, $client->request('GET', '/api/pages' . $path)->getStatusCode());
            self::assertSame(404, $client->request('GET', '/api/pages/' . $locale . '/title-must-not-become-the-address')->getStatusCode());
        }
    }

    public function testPlacementPublishedAddressChangeNeedsConfirmationAndPermissionsStaySeparated(): void
    {
        $client = $this->admin();
        $group = $this->save($client, 'group', ['en' => 'Dock', 'de' => 'Dock']);
        $page = $this->placed($client, 'Crane', $group['selectedId'], true);
        $state = $client->request('GET', '/api/admin/pages')->toArray();
        $ownerEntry = $page['ownerId'];
        $url = '/api/admin/content/' . $page['contentId'] . '/placements/' . $ownerEntry . '?revision=' . $state['revision'] . '&routesRevision=' . $state['routesRevision'] . '&confirm=true&confirmMembershipRemoval=true';
        self::assertSame(422, $client->request('DELETE', $url, self::JSON)->getStatusCode(), 'Withdrawing a published address needs the explicit confirmation.');
        self::assertSame(204, $client->request('DELETE', $url . '&confirmPaths=true', self::JSON)->getStatusCode());

        $editor = self::staff('editorial-content@example.org', profiles: [Profile::Editorial]);
        self::signInAs($client, $editor);
        self::assertSame(200, $client->request('GET', '/api/admin/content')->getStatusCode());
        $post = $client->request('POST', '/api/admin/content/' . $page['contentId'] . '/placements', ['json' => ['revision' => 0, 'routesRevision' => 'x']]);
        self::assertSame(403, $post->getStatusCode(), 'Editors never administer the structure.');
        self::assertSame(403, $client->request('DELETE', '/api/admin/content/' . $page['contentId'] . '/placements/' . $ownerEntry . '?revision=0&routesRevision=x&confirm=true', self::JSON)->getStatusCode());
        $contact = self::staff('contact-content@example.org', profiles: [Profile::Contact]);
        self::signInAs($client, $contact);
        self::assertSame(403, $client->request('GET', '/api/admin/content')->getStatusCode());
    }

    public function testContentKindIsStoredFilteredAndMismatchesAreReportedNotBlocked(): void
    {
        $client = $this->admin();
        $page = $this->placed($client, 'Kind page', null, true);
        $post = $this->unplaced($client, 'Kind post', ['en' => 'Body.', 'de' => 'Inhalt.'], 'Teaser.');
        self::assertSame('page', $client->request('GET', '/api/admin/blog/posts/' . $page['contentId'])->toArray()['kind'], 'Content created with a Page is a page.');
        self::assertSame('post', $client->request('GET', '/api/admin/blog/posts/' . $post)->toArray()['kind'], 'The blog create path still defaults to post.');
        $explicit = $client->request('POST', '/api/admin/blog/posts', ['json' => [...$this->content('Explicit page'), 'kind' => 'page']]);
        self::assertSame(201, $explicit->getStatusCode());
        self::assertSame(422, $client->request('POST', '/api/admin/blog/posts', ['json' => [...$this->content('Bad kind'), 'kind' => 'video']])->getStatusCode());
        self::assertSame([$post], array_column($client->request('GET', '/api/admin/content?kind=post')->toArray()['items'], 'id'));
        self::assertCount(2, $client->request('GET', '/api/admin/content?kind=page')->toArray()['items']);
        self::assertSame(422, $client->request('GET', '/api/admin/content?kind=video')->getStatusCode());

        // A post placed as a Page node and a page listed in a Listing are reported, never refused.
        $state = $client->request('GET', '/api/admin/pages')->toArray();
        $placed = $client->request('POST', '/api/admin/content/' . $post . '/placements', ['json' => ['revision' => $state['revision'], 'routesRevision' => $state['routesRevision']]]);
        self::assertSame(200, $placed->getStatusCode());
        $this->save($client, 'listing', ['en' => 'Mix', 'de' => 'Mix'], page: ['published' => true, 'members' => [$page['id']]]);
        $rows = array_column($client->request('GET', '/api/admin/content')->toArray()['items'], 'mismatches', 'id');
        self::assertSame(['post_placed_as_page'], $rows[$post]);
        self::assertSame(['page_in_listing'], $rows[$page['contentId']]);
    }

    public function testHidingTheOnlyPublishedChildOfAnAddressedGroupNeedsConfirmation(): void
    {
        $client = $this->admin();
        $group = $this->save($client, 'group', ['en' => 'Solo', 'de' => 'Solo']);
        $child = $this->placed($client, 'Only child', $group['selectedId'], true);
        self::assertSame(200, $client->request('GET', '/api/pages/de/solo')->getStatusCode());
        $hide = $this->put($client, $child['ownerId'], 'page', ['en' => 'Only child', 'de' => 'Only child'], page: ['version' => $child['version']], visible: false);
        self::assertSame(422, $hide->getStatusCode(), 'The Group address would vanish silently.');
        self::assertStringContainsString('route_confirmation', $hide->getContent(false));
        self::assertSame(200, $client->request('GET', '/api/pages/de/solo')->getStatusCode(), 'Nothing changed after the refusal.');
        $confirmed = $this->put($client, $child['ownerId'], 'page', ['en' => 'Only child', 'de' => 'Only child'], page: ['version' => $child['version']], confirm: true, visible: false);
        self::assertSame(200, $confirmed->getStatusCode(), $confirmed->getContent(false));
        self::assertSame(404, $client->request('GET', '/api/pages/de/solo')->getStatusCode());
    }

    public function testEditingALegacyOffGroupWithoutAddressKeepsItOff(): void
    {
        $client = $this->admin();
        $group = $this->save($client, 'group', ['en' => 'Services', 'de' => 'Dienste']);
        $child = $this->placed($client, 'Consulting', $group['selectedId'], true);
        self::assertSame('dienste/consulting', $child['paths']['de']);
        self::db()->executeStatement('UPDATE navigation_entry SET address = NULL WHERE id = ?', [$group['selectedId']]);
        $renamed = $this->put($client, $group['selectedId'], 'group', ['en' => 'Services', 'de' => 'Leistungen']);
        self::assertSame(200, $renamed->getStatusCode(), 'A legacy Group edit is no address change: ' . $renamed->getContent(false));
        self::assertNull($this->item($renamed->toArray(), $group['selectedId'])['address']);
        self::assertSame('consulting', $this->pageOf($renamed->toArray(), $child['id'])['paths']['de']);
        self::assertSame(200, $client->request('GET', '/api/pages/de/consulting')->getStatusCode());
    }

    public function testReadersWithoutStructureRightsSeeOnlyPublicPlacementDataAndPlacementWritesStayRefused(): void
    {
        $client = $this->admin();
        $group = $this->save($client, 'group', ['en' => 'Secret menu', 'de' => 'Geheimmenue']);
        $page = $this->placed($client, 'Quiet page', $group['selectedId'], true);
        $this->put($client, $group['selectedId'], 'group', ['en' => 'Secret menu', 'de' => 'Geheimmenue'], confirm: true, visible: false);
        $admin = json_encode($client->request('GET', '/api/admin/content')->toArray(), \JSON_THROW_ON_ERROR);
        self::assertStringContainsString('Secret menu', $admin);

        self::signInAs($client, self::staff('editorial-reader@example.org', profiles: [Profile::Editorial]));
        $editor = $client->request('GET', '/api/admin/content');
        self::assertSame(200, $editor->getStatusCode());
        self::assertStringNotContainsString('Secret menu', $editor->getContent(false));
        self::assertStringNotContainsString('geheimmenue', strtolower($editor->getContent(false)));
        self::assertSame([['hidden' => true, 'root' => 'nav:main']], $editor->toArray()['items'][0]['placements']);
        self::assertSame('', $editor->toArray()['routesRevision']);

        self::signInAs($client, self::staff('structure-admin-before@example.org'));
        $before = $client->request('GET', '/api/admin/pages')->toArray();
        $placements = json_encode($client->request('GET', '/api/admin/content')->toArray()['items'], \JSON_THROW_ON_ERROR);
        self::signInAs($client, self::staff('editorial-reader2@example.org', profiles: [Profile::Editorial]));

        foreach ([
            $client->request('POST', '/api/admin/content/' . $page['contentId'] . '/placements', ['json' => ['revision' => $before['revision'], 'routesRevision' => $before['routesRevision']]]),
            $client->request('DELETE', '/api/admin/content/' . $page['contentId'] . '/placements/' . $page['ownerId'] . '?revision=' . $before['revision'] . '&routesRevision=' . $before['routesRevision'] . '&confirm=true&confirmPaths=true&confirmMembershipRemoval=true', self::JSON),
        ] as $refused) {
            self::assertSame(403, $refused->getStatusCode(), 'A valid revision proves the permission, not a stale revision, refused the call.');
            self::assertStringNotContainsString('Secret menu', $refused->getContent(false));
            self::assertStringNotContainsString($page['contentId'], $refused->getContent(false));
        }
        self::signInAs($client, self::staff('structure-admin-again@example.org'));
        $after = $client->request('GET', '/api/admin/pages')->toArray();
        self::assertSame($before['routesRevision'], $after['routesRevision'], 'The refused calls changed no structure.');
        self::assertSame($before['revision'], $after['revision']);
        self::assertSame($placements, json_encode($client->request('GET', '/api/admin/content')->toArray()['items'], \JSON_THROW_ON_ERROR));
        self::assertCount(1, $client->request('GET', '/api/admin/content')->toArray()['items'][0]['placements']);
    }

    public function testSearchEscapesWildcardsFoldsCaseInTheDatabaseAndReportsTruncation(): void
    {
        $client = $this->admin();
        $percent = $this->unplaced($client, 'Rabatt sicher', ['en' => 'Save 100% now.', 'de' => 'Inhalt eins.'], 'Teaser.');
        $under = $this->unplaced($client, 'Snake name', ['en' => 'Use snake_case here.', 'de' => 'Inhalt zwei.'], 'Teaser.');
        $this->unplaced($client, 'Plain name', ['en' => 'Body three.', 'de' => 'Aepfel und Aerger.'], 'Teaser.');
        $umlaut = $this->unplaced($client, 'Obst', ['en' => 'Body four.', 'de' => 'Äpfel vom Land.'], 'Teaser.');
        $search = static fn (string $q): array => array_column($client->request('GET', '/api/admin/content?search=' . rawurlencode($q))->toArray()['items'], 'id');
        self::assertSame([$percent], $search('100%'), 'A percent sign is literal.');
        self::assertSame([$under], $search('e_c'), 'An underscore is literal.');
        self::assertSame([], $search('!'), 'The escape character is literal.');
        self::assertSame([$umlaut], $search('ÄPFEL'));
        self::assertSame([$umlaut], $search('äpfel'));
        $list = $client->request('GET', '/api/admin/content')->toArray();
        self::assertFalse($list['truncated']);
        self::assertSame(4, $list['total']);
    }

    public function testKindTagAndNotPlacedFiltersApplyBeforeTheRowCapSoTheOldestMatchStillAppears(): void
    {
        $client = $this->admin();
        $oldPost = $this->unplaced($client, 'Oldest post', ['en' => 'Body.', 'de' => 'Inhalt.'], 'Teaser.');
        $tag = $client->request('POST', '/api/admin/blog/tags', [...self::JSON, 'json' => ['translations' => [['locale' => 'en', 'name' => 'Old topic', 'slug' => 'old-topic']]]])->toArray();
        self::db()->insert('blog_post_tag', ['post_id' => $oldPost, 'term_id' => $tag['id']]);
        $this->placed($client, 'Newer placed page', null, true);
        $this->placed($client, 'Newest placed page', null, true);
        $capped = new EditorialPageContent(self::getContainer()->get(ReadBlog::class), self::getContainer()->get(WriteBlog::class), self::getContainer()->get(BlogRepository::class), self::getContainer()->get(Clock::class), self::getContainer()->get(\App\Core\Content\Application\Blocks\PublicBlocks::class), self::getContainer()->get(\App\Core\Blog\Application\PublicLanguages::class), self::getContainer()->get(\App\Core\Blog\Application\TaxonomyRepository::class), self::getContainer()->get(\App\Core\Blog\Application\LanguageStateStore::class), 2);
        // The two newest rows are placed pages: a cap applied first would hide the older post.
        $plain = $capped->index('', null, null);
        self::assertTrue($plain['truncated']);
        self::assertNotContains($oldPost, array_column($plain['rows'], 'id'));
        self::assertSame([$oldPost], array_column($capped->index('', null, null, 'post')['rows'], 'id'));
        self::assertSame([$oldPost], array_column($capped->index('', null, null, tag: $tag['id'])['rows'], 'id'));
        $placedIds = array_column($client->request('GET', '/api/admin/content?kind=page')->toArray()['items'], 'id');
        $unplaced = $capped->index('', null, null, null, $placedIds);
        self::assertSame([$oldPost], array_column($unplaced['rows'], 'id'));
        self::assertFalse($unplaced['truncated']);
    }

    public function testPublicNavigationOffersNoPathForAnAddressOffUnpublishedBelowOrHiddenGroup(): void
    {
        $client = $this->admin();
        $off = $this->save($client, 'group', ['en' => 'Off', 'de' => 'Aus']);
        $this->placed($client, 'Off child', $off['selectedId'], true);
        self::db()->executeStatement('UPDATE navigation_entry SET address = NULL WHERE id = ?', [$off['selectedId']]);
        $empty = $this->save($client, 'group', ['en' => 'Empty', 'de' => 'Leer']);
        $this->placed($client, 'Draft child', $empty['selectedId'], false);
        $hidden = $this->save($client, 'group', ['en' => 'Hidden', 'de' => 'Versteckt']);
        $this->placed($client, 'Hidden child', $hidden['selectedId'], true);
        $this->put($client, $hidden['selectedId'], 'group', ['en' => 'Hidden', 'de' => 'Versteckt'], confirm: true, visible: false);

        $items = $client->request('GET', '/api/navigation')->toArray()['items'];
        $groups = [];

        foreach ($items as $item) {
            $groups[$item['labels']['en']] = $item;
        }
        self::assertArrayNotHasKey('Hidden', $groups, 'A hidden Group is not offered at all.');
        self::assertNull($groups['Off']['paths'], 'A Group without an address has no link target.');
        self::assertNull($groups['Empty']['paths'], 'A Group with only unpublished pages below has no link target.');
    }

    public function testSitemapOmitsRedirectGroupsButKeepsOverviewGroups(): void
    {
        $client = $this->admin();
        $redirect = $this->save($client, 'group', ['en' => 'Redirecting', 'de' => 'Weiterleitung']);
        $this->placed($client, 'Target', $redirect['selectedId'], true);
        $overview = $this->save($client, 'group', ['en' => 'Overview', 'de' => 'Uebersicht'], page: ['address' => ['mode' => 'overview']]);
        $this->placed($client, 'Member', $overview['selectedId'], true);
        $paths = array_column(self::getContainer()->get(ReadPages::class)->sitemap(), 'path');
        self::assertNotContains('/de/weiterleitung', $paths);
        self::assertContains('/de/weiterleitung/target', $paths);
        self::assertContains('/de/uebersicht', $paths);
    }

    #[TestWith([false])]
    #[TestWith([true])]
    public function testDesignatedHomeListsOnlyCanonicalTranslationsAndFallbackRoots(bool $link): void
    {
        $client = $this->admin();

        if ($link) {
            $structure = self::getContainer()->get(StructureEntries::class);
            $structure->run('nav:main', static function () use ($structure): void {
                $structure->createBuiltin('nav:main', Uuid::v7()->toRfc4122(), ['en' => 'Home'], 'home');
            });
        }

        $page = $this->placed($client, 'Welcome', null, true);
        $this->placed($client, 'Private draft', null, false);
        $this->designateHome($page['id']);
        $paths = $client->request('GET', '/api/site')->toArray()['home']['paths'];
        self::assertEquals(['en' => 'welcome', 'de' => 'welcome'], $paths);
        $xml = $client->request('GET', '/sitemap.xml')->getContent();
        self::assertStringNotContainsString('private-draft', $xml);
        $document = new \DOMDocument();
        self::assertTrue($document->loadXML($xml, LIBXML_NONET));
        $xpath = new \DOMXPath($document);

        foreach (self::getContainer()->get(SiteLanguages::class)->enabled() as $locale) {
            $root = 'http://localhost/' . $locale;

            if (!isset($paths[$locale])) {
                self::assertSame(1, substr_count($xml, '<loc>' . $root . '</loc>'));

                continue;
            }

            self::assertStringNotContainsString('<loc>' . $root . '</loc>', $xml);
            self::assertStringNotContainsString('href="' . $root . '"', $xml);
            $url = '//*[local-name()="url"][*[local-name()="loc"]="' . $root . '/welcome"]';
            self::assertSame(1.0, $xpath->evaluate('count(' . $url . ')'));
            self::assertSame(3.0, $xpath->evaluate('count(' . $url . '/*[@hreflang])'));

            foreach (['en' => 'en', 'de' => 'de', 'x-default' => 'en'] as $language => $target) {
                self::assertSame('http://localhost/' . $target . '/welcome', $xpath->evaluate('string(' . $url . '/*[@hreflang="' . $language . '"]/@href)'));
            }
        }
    }

    public function testNoindexHomeExcludesBothPageAndRoot(): void
    {
        $client = $this->admin();
        $page = $this->placed($client, 'Hidden', null, true, noindex: true);
        $this->designateHome($page['id']);
        self::assertSame('hidden', $client->request('GET', '/api/site')->toArray()['home']['paths']['en']);
        $xml = $client->request('GET', '/sitemap.xml')->getContent();
        self::assertStringNotContainsString('/hidden', $xml);

        foreach (['en', 'de'] as $locale) {
            self::assertStringNotContainsString('http://localhost/' . $locale . '<', $xml);
            self::assertStringNotContainsString('http://localhost/' . $locale . '"', $xml);
        }
    }

    public function testPublicApiSitemapAndAlternatesOfferOnlyTheConfiguredLanguages(): void
    {
        try {
            $client = $this->admin();
            $page = $this->placed($client, 'Offered', null, true);
            $_SERVER['APP_LOCALES'] = '["en","fr","it","nl"]';
            $page = $this->pageOf($client->request('GET', '/api/admin/pages')->toArray(), $page['ownerId']);
            self::assertSame('offered', $page['paths']['de'], 'The editors still see the stored German address.');
            self::assertSame(200, $client->request('GET', '/api/pages/en/offered')->getStatusCode());
            self::assertSame(404, $client->request('GET', '/api/pages/de/offered')->getStatusCode(), 'A disabled language answers like an unknown one.');
            $sitemap = self::getContainer()->get(ReadPages::class)->sitemap();
            self::assertContains('/en/offered', array_column($sitemap, 'path'));
            self::assertNotContains('/de/offered', array_column($sitemap, 'path'));

            foreach ($sitemap as $row) {
                self::assertNotContains('de', array_column($row['alternates'], 'locale'));
            }
        } finally {
            unset($_SERVER['APP_LOCALES']);
        }
    }

    public function testAnAddressedGroupWithoutANameInALanguageReportsTheMissingLocale(): void
    {
        $client = $this->admin();
        $group = $this->save($client, 'group', ['en' => 'Only english']);
        $child = $this->placed($client, 'Bilingual', $group['selectedId'], true);
        self::assertArrayNotHasKey('de', $child['paths'], 'The Group silently removes the German address.');
        $state = $client->request('GET', '/api/admin/pages')->toArray();
        self::assertSame(['de'], $this->item($state, $group['selectedId'])['address']['missingLocales']);
        $fixed = $this->put($client, $group['selectedId'], 'group', ['en' => 'Only english', 'de' => 'Nur englisch'], confirm: true);
        self::assertSame(200, $fixed->getStatusCode(), $fixed->getContent(false));
        self::assertSame([], $this->item($fixed->toArray(), $group['selectedId'])['address']['missingLocales']);
    }

    public function testOnlyPublishedVisibleSubListingsContributeMembers(): void
    {
        $client = $this->admin();
        $a = $this->placed($client, 'Post a', null, true);
        $b = $this->placed($client, 'Post b', null, true);
        $c = $this->placed($client, 'Post c', null, true);
        $parent = $this->save($client, 'listing', ['en' => 'Hub', 'de' => 'Hub'], page: ['published' => true, 'members' => [$a['id']]]);
        $this->save($client, 'listing', ['en' => 'Draft sub', 'de' => 'Draft sub'], $parent['selectedId'], page: ['published' => false, 'members' => [$b['id']]]);
        $hidden = $this->save($client, 'listing', ['en' => 'Hidden sub', 'de' => 'Hidden sub'], $parent['selectedId'], page: ['published' => true, 'members' => [$c['id']]]);
        self::assertSame(2, $client->request('GET', '/api/pages/de/hub')->toArray()['total'], 'The draft sub-listing is left out, the visible one counts.');
        $row = $this->pageOf($hidden, $hidden['selectedId']);
        $off = $this->put($client, $hidden['selectedId'], 'listing', ['en' => 'Hidden sub', 'de' => 'Hidden sub'], page: ['version' => $row['version']], confirm: true, visible: false);
        self::assertSame(200, $off->getStatusCode(), $off->getContent(false));
        self::assertSame(1, $client->request('GET', '/api/pages/de/hub')->toArray()['total'], 'A hidden sub-listing contributes nothing.');
    }

    public function testConvertingALinkIntoAGroupDefaultsTheAddressOn(): void
    {
        $client = $this->admin();
        $state = $client->request('GET', '/api/admin/pages')->toArray();
        $link = $client->request('POST', '/api/admin/pages', ['json' => [...$this->body($state, 'link', ['en' => 'Convert me', 'de' => 'Konvertiere mich'], null), 'target' => ['type' => 'link', 'value' => 'https://example.org/']]]);
        self::assertSame(200, $link->getStatusCode(), $link->getContent(false));
        $id = $link->toArray()['selectedId'];
        self::assertNull($this->item($link->toArray(), $id)['address']);
        $converted = $this->put($client, $id, 'group', ['en' => 'Convert me', 'de' => 'Konvertiere mich']);
        self::assertSame(200, $converted->getStatusCode(), $converted->getContent(false));
        $address = $this->item($converted->toArray(), $id)['address'];
        self::assertTrue($address['enabled']);
        self::assertSame('/de/konvertiere-mich', $address['paths']['de'] ?? null);
    }

    public function testEditorialReadersSeeVisiblePlacementsInFullAndHiddenListingsRedacted(): void
    {
        $client = $this->admin();
        $post = $this->placed($client, 'Listed post', null, true);
        $this->save($client, 'listing', ['en' => 'Open listing', 'de' => 'Offene Liste'], page: ['published' => true, 'members' => [$post['id']]]);
        $secret = $this->save($client, 'listing', ['en' => 'Secret listing', 'de' => 'Geheime Liste'], page: ['published' => true, 'members' => [$post['id']]]);
        $row = $this->pageOf($secret, $secret['selectedId']);
        self::assertSame(200, $this->put($client, $secret['selectedId'], 'listing', ['en' => 'Secret listing', 'de' => 'Geheime Liste'], page: ['version' => $row['version']], confirm: true, visible: false)->getStatusCode());
        self::signInAs($client, self::staff('editorial-listing@example.org', profiles: [Profile::Editorial]));
        $response = $client->request('GET', '/api/admin/content/' . $post['contentId']);
        self::assertSame(200, $response->getStatusCode(), $response->getContent(false));
        $body = $response->toArray();
        self::assertSame('Listed post', $body['title']);
        self::assertSame('', $body['routesRevision']);
        self::assertStringNotContainsString('Secret listing', $response->getContent(false));
        self::assertStringNotContainsString('geheime-liste', $response->getContent(false));
        $full = array_values(array_filter($body['appearsIn'], static fn (array $entry): bool => !isset($entry['hidden'])));
        self::assertCount(1, $full);
        self::assertSame('Open listing', $full[0]['labels']['en']);
        self::assertSame('/de/offene-liste', $full[0]['urls']['de']);
        self::assertCount(1, array_filter($body['appearsIn'], static fn (array $entry): bool => true === ($entry['hidden'] ?? false)));
    }

    public function testContentSummaryCountsStatesPerKindMatchesTheFilteredLists(): void
    {
        $client = $this->admin();
        $page = $this->placed($client, 'Summary page', null, true);
        $post = $this->unplaced($client, 'Summary post', ['en' => 'Body.', 'de' => 'Inhalt.'], 'Teaser.');
        $summary = $client->request('GET', '/api/admin/content-summary')->toArray();
        self::assertSame(['pages', 'posts', 'truncated', 'recent'], array_keys($summary));
        self::assertSame(['published' => 1, 'draft' => 0, 'scheduled' => 0, 'expired' => 0, 'notPlaced' => 0], $summary['pages']);
        self::assertSame(['published' => 0, 'draft' => 1, 'scheduled' => 0, 'expired' => 0, 'notPlaced' => 1], $summary['posts']);
        self::assertFalse($summary['truncated']);
        self::assertEqualsCanonicalizing([$post, $page['contentId']], array_column($summary['recent'], 'id'));
        self::assertSame(['id', 'kind', 'title', 'publicationState', 'changedAt', 'visibleFrom', 'visibleUntil'], array_keys($summary['recent'][0]));
        self::assertSame($summary['pages']['published'], $client->request('GET', '/api/admin/content?kind=page&status=published')->toArray()['total']);
        self::assertSame($summary['posts']['draft'], $client->request('GET', '/api/admin/content?kind=post&status=draft')->toArray()['total']);
    }

    public function testSingleContentItemReadMatchesTheListItemAnd404sForUnknownIds(): void
    {
        $client = $this->admin();
        $page = $this->placed($client, 'Single page', null, true);
        $one = $client->request('GET', '/api/admin/content/' . $page['contentId']);
        self::assertSame(200, $one->getStatusCode(), $one->getContent(false));
        $item = $one->toArray();
        $listed = $client->request('GET', '/api/admin/content')->toArray();
        self::assertNotSame('', $item['routesRevision']);
        $expected = $listed['items'][0];
        self::assertNull($item['blogListings']);
        $actual = array_diff_key($item, ['routesRevision' => 0, 'blogListings' => 0]);
        // JSON object member order differs between the list projection and the detail DTO.
        ksort($expected);
        ksort($actual);
        self::assertSame($expected, $actual);
        self::assertSame(404, $client->request('GET', '/api/admin/content/019aaaaa-aaaa-7aaa-8aaa-aaaaaaaaaaaa')->getStatusCode());
        self::signInAs($client, self::staff('contact-single@example.org', profiles: [Profile::Contact]));
        self::assertSame(403, $client->request('GET', '/api/admin/content/' . $page['contentId'])->getStatusCode());
    }

    private function designateHome(string $id): void
    {
        $site = self::getContainer()->get(SiteRepository::class);
        $settings = $site->settings();
        self::assertNotNull($settings);
        $settings->changeHome($id);
        $site->saveSettings($settings);
    }

    /** @param array<string, mixed> $state */
    private function removal(Client $client, string $content, string $entry, array $state, string $root = 'nav:main', bool $membership = false): int
    {
        return $client->request('DELETE', '/api/admin/content/' . $content . '/placements/' . $entry . '?root=' . $root . '&revision=' . $state['revision'] . '&routesRevision=' . $state['routesRevision'] . '&confirm=true&confirmPaths=true' . ($membership ? '&confirmMembershipRemoval=true' : ''), self::JSON)->getStatusCode();
    }

    private function admin(): Client
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json', 'Origin' => 'http://localhost']]);
        self::getContainer()->get(SettingsSeeder::class)->seed();
        self::signInAs($client, self::staff('structure-admin@example.org'));

        return $client;
    }

    /** @param array<string, mixed> $state
     * @return array<string, mixed> */
    private function item(array $state, mixed $id): array
    {
        /** @var list<array<string, mixed>> $items */
        $items = $state['items'];

        return array_first(array_filter($items, static fn (array $item): bool => $item['id'] === $id)) ?? throw new \LogicException('Missing entry.');
    }

    /** @param array<string, mixed> $state
     * @return array<string, mixed> */
    private function pageOf(array $state, mixed $idOrOwner): array
    {
        /** @var list<array<string, mixed>> $pages */
        $pages = $state['pages'];

        return array_first(array_filter($pages, static fn (array $page): bool => $page['id'] === $idOrOwner || $page['ownerId'] === $idOrOwner)) ?? throw new \LogicException('Missing Page.');
    }

    /** @param array<string, mixed> $state */
    private function entryPage(array $state, string $owner): string
    {
        return $this->pageOf($state, $owner)['id'];
    }

    /** Create a Page with content under a parent entry; published or draft. Returns the Page read model.
     * @param array<string, string> $bodies
     *
     * @return array<string, mixed> */
    private function placed(Client $client, string $title, ?string $parent, bool $publish, array $bodies = [], bool $noindex = false): array
    {
        $state = $client->request('GET', '/api/admin/pages')->toArray();
        $response = $client->request('POST', '/api/admin/pages', ['json' => $this->body($state, 'page', ['en' => $title, 'de' => $title], $parent, content: $this->content($title, $bodies, noindex: $noindex))]);
        self::assertSame(200, $response->getStatusCode(), $response->getContent(false));
        $page = $this->pageOf($response->toArray(), $response->toArray()['selectedId']);

        if ($publish) {
            $this->publish($client, $page);
        }

        return $page;
    }

    /** @param array<string, mixed> $page */
    private function publish(Client $client, array $page): void
    {
        self::assertSame(200, $client->request('POST', '/api/admin/blog/posts/' . $page['contentId'] . '/publish', ['json' => new \stdClass()])->getStatusCode());
    }

    /** @param array<string, string> $bodies */
    private function unplaced(Client $client, string $title, array $bodies, string $teaser): string
    {
        $response = $client->request('POST', '/api/admin/blog/posts', ['json' => $this->content($title, $bodies, $teaser)]);
        self::assertSame(201, $response->getStatusCode(), $response->getContent(false));

        return $response->toArray()['id'];
    }

    /** @param array<string, string> $bodies
     * @return array<string, mixed> */
    private function content(string $title, array $bodies = [], string $teaser = 'A real editorial teaser.', bool $noindex = false): array
    {
        $translations = [];

        foreach (['en', 'de'] as $locale) {
            $translations[] = ['locale' => $locale, 'title' => $title, 'slug' => strtolower(str_replace(' ', '-', $title)) . '-' . $locale . '-' . bin2hex(random_bytes(3)), 'excerpt' => $teaser, 'bodyMarkdown' => $bodies[$locale] ?? 'Real article body.', 'seoTitle' => null, 'metaDescription' => null, 'noindex' => $noindex, 'nofollow' => false];
        }

        return ['status' => 'draft', 'publishedAt' => null, 'categoryIds' => [], 'tagIds' => [], 'teaserMediaId' => null, 'translations' => $translations];
    }

    /** @param array<string, string> $labels
     * @param array<string, mixed> $page
     *
     * @return array<string, mixed> */
    private function save(Client $client, string $kind, array $labels, ?string $parent = null, array $page = []): array
    {
        $state = $client->request('GET', '/api/admin/pages')->toArray();
        $address = $page['address'] ?? null;
        unset($page['address']);
        $body = $this->body($state, $kind, $labels, $parent, $page);

        if (null !== $address) {
            $body['address'] = $address;
        }
        $response = $client->request('POST', '/api/admin/pages', ['json' => $body]);
        self::assertSame(200, $response->getStatusCode(), $response->getContent(false));

        return $response->toArray();
    }

    /** @param array<string, string> $labels
     * @param array<string, mixed> $page
     * @param array<string, mixed>|null $address */
    private function put(Client $client, string $id, string $kind, array $labels, array $page = [], ?array $address = null, bool $confirm = false, bool $visible = true): ResponseInterface
    {
        $state = $client->request('GET', '/api/admin/pages')->toArray();
        $body = $this->body($state, $kind, $labels, null);
        unset($body['parentId']);
        $body['visible'] = $visible;
        $body['confirmPaths'] = $confirm;

        if (null !== $address) {
            $body['address'] = $address;
        }

        if ('group' !== $kind) {
            // Omission is the contract: members, listing and publication are preserved unless given.
            $body['page'] = $page + ['slugs' => $body['page']['slugs']];
        }

        return $client->request('PUT', '/api/admin/pages/' . $id, ['json' => $body]);
    }

    /** @param array<string, mixed> $state
     * @param array<string, string>     $labels
     * @param array<string, mixed>      $page
     * @param array<string, mixed>|null $content
     *
     * @return array<string, mixed> */
    private function body(array $state, string $kind, array $labels, ?string $parent, array $page = [], ?array $content = null): array
    {
        $slugs = [];

        foreach ($labels as $locale => $_label) {
            $slugs[$locale] = ['slug' => 'automatic', 'automatic' => true];
        }
        $body = ['revision' => $state['revision'], 'routesRevision' => $state['routesRevision'], 'kind' => $kind, 'labels' => $labels, 'parentId' => $parent, 'visible' => true, 'newTab' => false];

        if ('group' !== $kind) {
            $body['page'] = $page + ['slugs' => $slugs, 'members' => [], 'published' => false, 'listing' => 'blog'];
        }

        return null === $content ? $body : [...$body, 'content' => $content];
    }
}
