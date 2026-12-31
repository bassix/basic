<?php

declare(strict_types=1);

namespace App\Tests\Functional\Content;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Content\Application\DevelopmentPages;
use App\Core\Content\Application\PageReader;
use App\Core\Identity\Application\PermissionCatalog;
use App\Tests\Support\ContentV4Kernel;
use App\Tests\Support\PublicationMedia;
use App\Tests\Support\StaffAccounts;
use Doctrine\DBAL\Connection;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Component\Uid\Uuid;

#[Group('content-v4')]
#[Group('critical')]
final class PageAdministrationApiTest extends ApiTestCase
{
    use StaffAccounts;
    use PublicationMedia;
    #[\Override] protected static ?bool $alwaysBootKernel = true;

    protected function tearDown(): void
    {
        $this->cleanPublicationMedia();
        parent::tearDown();
    }

    public function testSingleRemovalRequiresTheSelectedPublicationRevisionEvenAfterRepublication(): void
    {
        $client = $this->editor();
        $id = $this->create($client, 'selected-again')['id'];
        $url = '/api/admin/pages/' . $id;
        $this->publish($client, $id, 'en');
        $selected = $client->request('GET', $url)->toArray();
        $this->publish($client, $id, 'en');
        $current = $client->request('GET', $url)->toArray();
        self::assertSame($selected['version'], $current['version']);
        $trash = static fn (array $body): \Symfony\Contracts\HttpClient\ResponseInterface => $client->request('POST', $url . '/trash', ['headers' => ['Origin' => 'http://localhost'], 'json' => $body]);
        $body = ['version' => $selected['version']];
        self::assertSame(422, $trash($body)->getStatusCode());
        self::assertSame(422, $trash($body + ['publicationRevision' => ['en' => 1]])->getStatusCode());
        $response = $trash($body + ['publicationRevision' => $selected['publicationRevision']]);
        self::assertSame(409, $response->getStatusCode());
        self::assertSame('version_conflict', $response->toArray(false)['code']);
        self::assertStringContainsString('Public English', $client->request('GET', '/api/pages/en/selected-again')->getContent());
        self::assertTrue($trash($body + ['publicationRevision' => $current['publicationRevision']])->toArray()['changed']);
    }
    public function testPublishingAfterSelectionPreventsRemovalOnlyForChangedPages(): void
    {
        $client = $this->editor();
        $english = $this->create($client, 'selected-english');
        $german = $this->create($client, 'selected-german');
        $other = $this->create($client, 'selected-other');
        $rows = array_column($client->request('GET', '/api/admin/pages?locale=en&search=selected-')->toArray()['items'], null, 'id');
        $items = array_map(static fn (string $id): array => ['id' => $id, 'publicationRevision' => $rows[$id]['publicationRevision'], 'version' => $rows[$id]['version']], [$english['id'], $german['id'], $other['id']]);

        $this->publish($client, $english['id'], 'en');
        $this->publish($client, $german['id'], 'de');
        $result = $client->request('POST', '/api/admin/pages/bulk', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['action' => 'trash', 'items' => $items]])->toArray()['items'];
        self::assertSame(array_column($items, 'id'), array_column($result, 'id'));
        self::assertSame(['version_conflict', 'version_conflict', null], array_column($result, 'reason'));
        self::assertSame([false, false, true], array_column($result, 'changed'));
        self::assertStringContainsString('Public English', $client->request('GET', '/api/pages/en/selected-english')->getContent());
        self::assertStringContainsString('stored-needle', $client->request('GET', '/api/pages/de/selected-german')->getContent());
        self::assertTrue($client->request('GET', '/api/admin/pages/' . $other['id'])->toArray()['trashed']);
    }

    public function testSlugOnlyMatchesIgnoreCaseAndRespectTypeAndTrash(): void
    {
        $client = $this->editor();
        $listing = $this->create($client, 'slug-parent', 'listing');

        foreach (['page', 'post'] as $type) {
            $page = $this->create($client, 'different-' . $type, $type, 'post' === $type ? $listing['entryId'] : null);
            self::getContainer()->get(Connection::class)->update('page_translation', ['slug' => 'address-only-' . $type], ['page_id' => $page['id'], 'locale' => 'de']);
            $url = '/api/admin/pages?type=' . $type . '&search=DrEsS-OnL';
            self::assertSame([$page['id']], array_column($client->request('GET', $url)->toArray()['items'], 'id'));
            self::assertSame(0, $client->request('GET', $url . '&status=trash')->toArray()['total']);
            $this->action($client, $page['id'], 'trash', $page['version'])->toArray();
            self::assertSame(0, $client->request('GET', $url)->toArray()['total']);
            self::assertSame([$page['id']], array_column($client->request('GET', $url . '&status=trash')->toArray()['items'], 'id'));
        }
    }

    public function testManagedLinksFollowOnePageAcrossRootsAndSurviveAsOfflineEntries(): void
    {
        $client = $this->editor();
        $page = $this->create($client, 'cross-root');
        $id = $page['id'];
        $this->publish($client, $id, 'en');
        $headers = ['Origin' => 'http://localhost'];
        $menu = static fn (): array => $client->request('GET', '/api/navigation')->toArray();
        $footer = static fn (): ?array => array_find($menu()['footer'], static fn (array $row): bool => 'Cross-root' === ($row['labels']['en'] ?? null));

        $catalog = $client->request('GET', '/api/admin/structure/roots')->toArray();
        $created = $client->request('POST', '/api/admin/structure/roots', ['headers' => $headers, 'json' => ['revision' => $catalog['revision'], 'labels' => ['en' => 'Second menu']]])->toArray();
        $custom = array_first(array_diff(array_column($created['items'], 'key'), array_column($catalog['items'], 'key')));
        self::assertIsString($custom);
        $links = [];
        $sitemap = $client->request('GET', '/api/sitemap')->toArray()['items'];
        $canonical = $client->request('GET', '/api/pages/en/cross-root')->toArray()['seo'];

        foreach (['nav:main', $custom, 'nav:footer'] as $root) {
            $url = '/api/admin/structure?root=' . $root;
            $state = $client->request('GET', $url)->toArray();
            self::assertSame(array_column($client->request('GET', '/api/admin/pages')->toArray()['items'], 'id'), array_column($state['pages'], 'id'));
            $body = ['revision' => $state['revision'], 'routesRevision' => $state['routesRevision'], 'kind' => 'link', 'labels' => 'nav:main' === $root ? ['en' => 'Second appearance'] : [], 'visible' => true, 'newTab' => false, 'target' => ['type' => 'managed', 'value' => $id]];
            $saved = $client->request('POST', $url, ['headers' => $headers, 'json' => $body])->toArray();
            $link = array_column($saved['items'], null, 'id')[$saved['selectedId']];
            $links[$root] = $link['id'];
            self::assertSame($body['target'], $link['target']);
            self::assertNull($link['address']);
            self::assertSame($page['entryId'], array_column($saved['pages'], 'ownerId', 'id')[$id]);
        }
        self::assertSame($sitemap, $client->request('GET', '/api/sitemap')->toArray()['items']);
        self::assertSame($canonical, $client->request('GET', '/api/pages/en/cross-root')->toArray()['seo']);
        self::assertContains('Second appearance', array_column(array_column($menu()['items'], 'labels'), 'en'));
        $first = $footer();
        self::assertNotNull($first);
        self::assertSame(['en' => '/en/cross-root'], $first['paths']);
        self::assertSame(['en' => 'Cross-root'], $first['labels']);
        $db = self::getContainer()->get(Connection::class);
        $db->update('page', ['visible_from' => '2099-01-01 00:00:00'], ['id' => $id]);
        $scheduled = $footer();
        self::assertNull($scheduled, 'Scheduled page');
        $db->update('page', ['visible_from' => null, 'visible_until' => '2000-01-01 00:00:00'], ['id' => $id]);
        $expired = $footer();
        self::assertNull($expired, 'Expired page');
        $db->update('page', ['visible_until' => null], ['id' => $id]);

        // Leave only a former address so no row ordering can mask a stale link.
        $path = ['page_id' => $id, 'locale' => 'en', 'path' => 'cross-root'];
        $db->update('page_path', ['current' => false], $path, ['current' => \Doctrine\DBAL\Types\Types::BOOLEAN]);
        $former = $footer();
        self::assertNull($former, 'Former address');
        $db->update('page_path', ['current' => true], $path, ['current' => \Doctrine\DBAL\Types\Types::BOOLEAN]);
        $restored = $footer();
        self::assertNotNull($restored);
        $this->publish($client, $id, 'de');
        $change = $this->change($page);
        $change['translations'][0]['slug'] = 'neue-adresse';
        $change['translations'][0]['title'] = 'Neuer Titel';
        $url = '/api/admin/pages/' . $id;
        $saved = $client->request('PUT', $url, ['headers' => $headers, 'json' => [...$change, 'confirmPaths' => true]])->toArray();
        $draft = $footer();
        self::assertNotNull($draft);
        self::assertSame('/de/neue-adresse', $draft['paths']['de']);
        self::assertSame('Cross-root', $draft['labels']['de']);
        $this->publish($client, $id, 'de');
        $updated = $footer();
        self::assertNotNull($updated);
        self::assertSame('Neuer Titel', $updated['labels']['de']);
        self::assertSame('/en/cross-root', $updated['paths']['en']);
        self::assertArrayNotHasKey('fr', $updated['labels']);
        $client->request('POST', '/api/admin/pages/bulk', ['headers' => $headers, 'json' => ['action' => 'withdraw', 'items' => [['id' => $id, 'publicationRevision' => $client->request('GET', $url)->toArray()['publicationRevision'], 'version' => $saved['version']]]]])->toArray();
        self::assertNull($footer());
        $this->publish($client, $id, 'en');
        self::assertNotNull($footer());
        $version = $client->request('GET', $url)->toArray()['version'];
        $this->action($client, $id, 'trash', $version)->toArray();
        self::assertNull($footer());
        $this->action($client, $id, 'delete', $version + 1)->toArray();
        self::assertNull($footer());
        $state = $client->request('GET', '/api/admin/structure?root=nav:footer')->toArray();
        self::assertNotContains($id, array_column($state['pages'], 'id'));
        self::assertContains($links['nav:footer'], array_column($state['items'], 'id'));
    }

    public function testStructureRetainsDocumentAfterTrashAndRefusesNewTargets(): void
    {
        $client = $this->editor();
        $url = '/api/admin/structure';
        $asset = new \App\Core\Media\Domain\MediaAsset(Uuid::v7()->toRfc4122(), hash('sha256', 'structure'), 'document');
        $asset->mime = 'application/pdf';
        $asset->markReady();
        $entities = self::getContainer()->get(\Doctrine\ORM\EntityManagerInterface::class);
        $entities->persist($asset);
        $entities->flush();
        $state = $client->request('GET', $url)->toArray();
        $write = static function (array $state, string $target, string $id = '') use ($client, $url): \Symfony\Contracts\HttpClient\ResponseInterface {
            $body = ['revision' => $state['revision'], 'routesRevision' => $state['routesRevision'], 'kind' => 'link', 'visible' => true, 'newTab' => false, 'labels' => ['en' => '' === $id ? 'Price list' : 'Renamed'], 'target' => ['type' => 'link', 'value' => 'media:' . $target]];

            return $client->request('' === $id ? 'POST' : 'PUT', $url . $id, ['headers' => ['Origin' => 'http://localhost'], 'json' => $body]);
        };
        $saved = $write($state, $asset->id)->toArray();
        $asset = $entities->find(\App\Core\Media\Domain\MediaAsset::class, $asset->id);
        self::assertNotNull($asset);
        $asset->trash(['by' => 'test']);
        $entities->flush();
        $edited = $write($saved, $asset->id, '/' . $saved['selectedId'])->toArray();
        self::assertSame('Renamed', array_column($edited['items'], 'labels', 'id')[$saved['selectedId']]['en']);

        foreach ([$asset->id, Uuid::v7()->toRfc4122()] as $target) {
            $error = $write($edited, $target);
            self::assertSame(422, $error->getStatusCode());
            self::assertSame('target.value', $error->toArray(false)['violations'][0]['field']);
        }
    }

    public function testTrashedPageKeepsItsOwnerAndExistingLinksButRejectsNewLinks(): void
    {
        $client = $this->editor();
        $page = $this->create($client, 'keep-name');
        $headers = ['Origin' => 'http://localhost'];
        $url = '/api/admin/structure';
        $footer = '?root=nav:footer';
        $state = $client->request('GET', $url . $footer)->toArray();
        $body = static fn (array $state): array => ['revision' => $state['revision'], 'routesRevision' => $state['routesRevision'], 'kind' => 'link', 'labels' => ['de' => 'Mein Link'], 'visible' => true, 'newTab' => false, 'target' => ['type' => 'managed', 'value' => $page['id']]];
        $link = $client->request('POST', $url . $footer, ['headers' => $headers, 'json' => $body($state)])->toArray()['selectedId'];
        self::assertStringContainsString('Mein Link', json_encode($client->request('GET', $url . $footer)->toArray()['preview'], JSON_THROW_ON_ERROR));
        $this->action($client, $page['id'], 'trash', $page['version'])->toArray();

        foreach (['' => $page['entryId'], $footer => $link] as $query => $entry) {
            $state = $client->request('GET', $url . $query)->toArray();
            $target = array_column($state['pages'], null, 'id')[$page['id']];
            self::assertTrue($target['trashed']);
            $preview = json_encode($state['preview'], JSON_THROW_ON_ERROR);
            self::assertStringNotContainsString('Mein Link', $preview);
            self::assertStringNotContainsString('Keep-name', $preview);
            self::assertSame($page['entryId'], $target['ownerId']);
            self::assertSame('Keep-name', $target['labels']['en']);
            $labels = array_column($state['items'], 'labels', 'id')[$entry];
            self::assertSame('Keep-name', $target['labels']['de']);
            self::assertSame('' === $query ? [] : ['de' => 'Mein Link'], $labels);
            self::assertSame('' === $query ? 'Keep-name' : 'Mein Link', $labels['de'] ?? $target['labels']['de']);

            if ('' === $query) {
                $state = $client->request('PUT', $url . '/' . $entry, ['headers' => $headers, 'json' => [...$body($state), 'kind' => 'page', 'labels' => [], 'visible' => false]])->toArray();
                self::assertSame([], array_column($state['items'], 'labels', 'id')[$entry]);
            }
            $edit = [...$body($state), 'labels' => [...$labels, 'en' => 'Edited'], 'visible' => false];
            $saved = $client->request('PUT', $url . '/' . $entry . $query, ['headers' => $headers, 'json' => $edit])->toArray();
            $row = array_column($saved['items'], null, 'id')[$entry];
            self::assertSame($labels, array_diff_key($row['labels'], ['en' => true]));
            self::assertSame('Edited', $row['labels']['en']);
            self::assertFalse($row['visible']);
        }
        $state = $client->request('GET', $url . $footer)->toArray();
        self::assertSame(422, $client->request('POST', $url . $footer, ['headers' => $headers, 'json' => $body($state)])->getStatusCode());
    }

    public function testStructureWithoutPageReadHidesManagedLabelsAndPreviewPaths(): void
    {
        $actions = ['admin.access', 'structure.read', 'structure.write', 'navigation.write', 'blog.read', 'page.read', 'page.write', 'content.read', 'content.write'];
        $catalog = self::createStub(PermissionCatalog::class);
        $catalog->method('actionsFor')->willReturnCallback(static function () use (&$actions): array { return $actions; });
        $client = $this->editor($catalog);
        $page = $this->create($client, 'private-destination');
        $listing = $this->create($client, 'private-listing', 'listing');
        $url = '/api/admin/structure?root=nav:footer';
        $state = $client->request('GET', $url)->toArray();
        $body = ['revision' => $state['revision'], 'routesRevision' => $state['routesRevision'], 'kind' => 'link', 'labels' => ['en' => 'Private-destination'], 'visible' => true, 'newTab' => false, 'target' => ['type' => 'managed', 'value' => $page['id']]];
        $link = $client->request('POST', $url, ['headers' => ['Origin' => 'http://localhost'], 'json' => $body])->toArray()['selectedId'];
        $actions = array_values(array_diff($actions, ['page.read']));
        $footer = $client->request('GET', $url)->toArray();
        self::assertSame([], $footer['pages']);
        self::assertStringNotContainsStringIgnoringCase('private-destination', json_encode($footer, \JSON_THROW_ON_ERROR));
        $state = $client->request('GET', '/api/admin/structure')->toArray();

        foreach ([$link => $footer, $page['entryId'] => $state] as $entry => $read) {
            self::assertSame('', array_column($read['items'], 'target', 'id')[$entry]['value']);
            $edit = [...$body, 'revision' => $read['revision'], 'routesRevision' => $read['routesRevision'], 'labels' => ['en' => 'Forbidden']];
            $response = $client->request('PUT', '/api/admin/structure/' . $entry . ($entry === $link ? '?root=nav:footer' : ''), ['headers' => ['Origin' => 'http://localhost'], 'json' => $edit]);
            self::assertSame(403, $response->getStatusCode());
        }
        self::assertArrayNotHasKey('listingOwner', array_column($state['items'], null, 'id')[$listing['entryId']]);
        self::assertSame([], $state['pages']);
        self::assertStringNotContainsStringIgnoringCase('private-destination', json_encode($state, \JSON_THROW_ON_ERROR));
        $response = $client->request('POST', '/api/admin/structure', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['revision' => $state['revision'], 'routesRevision' => $state['routesRevision'], 'kind' => 'link', 'labels' => [], 'visible' => true, 'newTab' => false, 'target' => ['type' => 'managed', 'value' => $page['id']]]]);
        self::assertSame(422, $response->getStatusCode());
    }

    public function testListingOwnerKeepsItsTypeWithoutOfferingDisabledBlogTargets(): void
    {
        $client = $this->editor();
        $listing = $this->create($client, 'menu-list', 'listing');
        $trash = $this->create($client, 'old-list', 'listing');
        $this->action($client, $trash['id'], 'trash', $trash['version'])->toArray();
        $state = $client->request('GET', '/api/admin/structure')->toArray();
        self::assertTrue(array_column($state['items'], null, 'id')[$trash['entryId']]['listingTrashed']);
        self::getContainer()->get(\App\Core\Shared\Application\ModuleGate::class)->change(\App\Core\Shared\Module\ModuleRegistry::BLOG, false, cascade: true);
        $state = $client->request('GET', '/api/admin/structure')->toArray();
        self::assertNotContains($listing['id'], array_column($state['pages'], 'id'));
        self::assertTrue(array_column($state['items'], null, 'id')[$listing['entryId']]['listingOwner']);
        self::assertNotContains($trash['id'], array_column($state['pages'], 'id'));
        $entry = array_column($state['items'], null, 'id')[$trash['entryId']];
        self::assertTrue($entry['listingOwner']);
        self::assertTrue($entry['listingTrashed']);
        self::assertSame('Old-list', $entry['labels']['en']);
    }

    public function testReleaseInventoryFollowsPublishedSnapshotsAcrossBlogSwitches(): void
    {
        $client = $this->editor();
        $page = $this->create($client, 'inventory-page');
        $listing = $this->create($client, 'inventory-list', 'listing');
        $post = $this->create($client, 'inventory-post', 'post', $listing['entryId']);
        $db = self::getContainer()->get(Connection::class);
        $asset = $this->readyImage();
        $teaser = $asset->id;
        $image = Uuid::v7()->toRfc4122();
        $draft = Uuid::v7()->toRfc4122();
        $this->publish($client, $page['id'], 'en');
        $this->publish($client, $post['id'], 'en');
        $db->update('page', ['teaser_media_id' => $draft], ['id' => $post['id']]);
        $where = ['page_id' => $post['id'], 'locale' => 'en', 'kind' => 'published'];
        $fields = json_decode((string) $db->fetchOne("SELECT fields FROM page_snapshot WHERE page_id = ? AND kind = 'published'", [$post['id']]), true, 16, JSON_THROW_ON_ERROR);
        $fields['teaserMediaId'] = $teaser;
        $db->update('page_snapshot', ['fields' => json_encode($fields, JSON_THROW_ON_ERROR), 'teaser_media_id' => $teaser], $where);
        $block = ['id' => Uuid::v7()->toRfc4122(), 'type' => 'image', 'version' => 1, 'shared' => ['media' => $image, 'variant' => 'full'], 'translations' => [], 'omittedIn' => []];
        $db->update('content_snapshot', ['blocks' => json_encode([$block], JSON_THROW_ON_ERROR)], ['content_id' => $page['contents'][0]['contentId'], 'kind' => 'published']);
        $uses = self::getContainer()->get(\App\Core\Media\Application\PublicMediaUses::class);
        $gate = self::getContainer()->get(\App\Core\Shared\Application\ModuleGate::class);
        $now = self::getContainer()->get(\App\Core\Shared\Application\Clock::class)->now();
        $before = $uses->at($now);
        $revision = $uses->revision();
        self::assertEqualsCanonicalizing([$image, $teaser], array_column($before, 'assetId'));
        $inventory = self::getContainer()->get(\App\Core\Media\Application\ReleaseInventory::class);
        self::assertContains($teaser, array_column($inventory->report($now)['candidates'], 'id'));
        $assetRow = static fn (): array|false => $db->fetchAssociative('SELECT version,trashed,released_profile FROM media_asset WHERE id = ?', [$teaser]);
        $stored = $assetRow();
        self::assertIsArray($stored);
        $gate->change(\App\Core\Shared\Module\ModuleRegistry::BLOG, false, cascade: true);
        self::assertSame($stored, $assetRow());
        self::assertFileExists(self::getContainer()->getParameter('app.media_dir') . '/private/' . $teaser . '/original');
        self::assertNotContains($teaser, array_column($inventory->report($now)['candidates'], 'id'));
        self::assertSame([$image], array_column($uses->at($now), 'assetId'));
        self::assertSame($draft, $db->fetchOne('SELECT teaser_media_id FROM page WHERE id = ?', [$post['id']]));
        $gate->change(\App\Core\Shared\Module\ModuleRegistry::BLOG, true);
        self::assertSame($revision, $uses->revision());
        self::assertSame($before, $uses->at($now));
        self::assertContains($teaser, array_column($inventory->report($now)['candidates'], 'id'));
        $db->update('page', ['visible_until' => '2000-01-01 00:00:00'], ['id' => $post['id']]);
        self::assertSame([$image], array_column($uses->at($now), 'assetId'));
    }

    public function testPostTermFiltersIntersectAndMatchActiveCounts(): void
    {
        $client = $this->editor();
        $listing = $this->create($client, 'term-list', 'listing');
        $category = Uuid::v7()->toRfc4122();
        $tag = Uuid::v5(Uuid::fromString(Uuid::NAMESPACE_URL), 'imported-tag')->toRfc4122();
        $db = self::getContainer()->get(Connection::class);
        $one = $this->create($client, 'term-one', 'post', $listing['entryId']);
        $two = $this->create($client, 'term-two', 'post', $listing['entryId']);
        $trash = $this->create($client, 'term-trash', 'post', $listing['entryId']);

        foreach ([$one, $two, $trash] as $page) {
            $db->insert('page_category', ['page_id' => $page['id'], 'term_id' => $category]);
        }
        $db->insert('page_tag', ['page_id' => $one['id'], 'term_id' => $tag]);
        self::assertSame(200, $this->action($client, $trash['id'], 'trash', $trash['version'])->getStatusCode());
        $url = '/api/admin/pages?type=post&category=' . $category;
        $counts = self::getContainer()->get(\App\Core\Content\Application\TaxonomyPages::class);
        $kernel = self::$kernel;
        self::assertInstanceOf(ContentV4Kernel::class, $kernel);
        $counter = $kernel->queryCounter();
        $counter->beginCapture();
        $list = $client->request('GET', $url)->toArray();
        $reads = $counter->endCapture();
        self::assertCount(3, array_filter($reads, static fn (array $read): bool => str_contains($read['sql'], 'FROM page_category WHERE term_id')), 'The selection and the numbers of both views.');
        self::assertCount(2, array_filter($reads, static fn (array $read): bool => str_contains($read['sql'], 'SELECT COUNT(*) FROM page p ')), 'One count for each view.');
        self::assertSame(2, $list['total']);
        self::assertSame([2, 1], [$list['activeTotal'], $list['trashTotal']]);
        self::assertEqualsCanonicalizing([$one['id'], $two['id']], array_column($list['items'], 'id'));
        self::assertSame(1, $counts->counts('category', true)[$category]);
        self::assertSame($counts->counts('category')[$category], $list['total']);
        self::assertSame($counts->counts('tag')[$tag], $client->request('GET', '/api/admin/pages?type=post&tag=' . $tag)->toArray()['total']);
        $tagged = $client->request('GET', $url . '&tag=' . $tag)->toArray();
        self::assertSame([$one['id']], array_column($tagged['items'], 'id'));
        self::assertSame([1, 0], [$tagged['activeTotal'], $tagged['trashTotal']], 'The number of the trash follows the filters.');
        $trashed = $client->request('GET', $url . '&search=term&status=trash')->toArray();
        self::assertSame([1, 2, 1], [$trashed['total'], $trashed['activeTotal'], $trashed['trashTotal']]);
        $drafts = $client->request('GET', $url . '&state=published')->toArray();
        self::assertSame([0, 0, 1], [$drafts['total'], $drafts['activeTotal'], $drafts['trashTotal']], 'The trash knows no state.');
        self::assertSame(0, $client->request('GET', $url . '&tag=' . $category)->toArray()['total']);
        self::assertSame(422, $client->request('GET', '/api/admin/pages?type=page&tag=' . $tag)->getStatusCode());
        self::assertSame(422, $client->request('GET', $url . '&tag[]=bad')->getStatusCode());
    }

    public function testBulkPostDatesUseTheSinglePublisherAndRetainExplicitDates(): void
    {
        $client = $this->editor();
        $listing = $this->create($client, 'dated-list', 'listing');
        $db = self::getContainer()->get(Connection::class);
        $items = [];

        foreach ([null, '2020-01-01 12:00:00', '2036-01-01 12:00:00'] as $index => $date) {
            $id = $this->create($client, 'dated-post-' . $index, 'post', $listing['entryId'])['id'];
            $db->update('page', ['published_at' => $date], ['id' => $id]);
            $check = $client->request('GET', '/api/admin/pages/' . $id . '/publication-check?locale=en')->toArray();
            $items[] = ['id' => $id, 'version' => $check['pageVersion'], 'locale' => 'en', 'revision' => 0, 'checkRevision' => $check['checkRevisions']['en']];
        }
        $preview = $client->request('POST', '/api/admin/pages/bulk/publication-check', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['ids' => array_column($items, 'id'), 'locale' => 'en']])->toArray();
        self::assertSame([null, '2020-01-01T12:00:00+00:00', '2036-01-01T12:00:00+00:00'], array_column($preview['items'], 'retainedDate'));
        $reply = $client->request('POST', '/api/admin/pages/bulk', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['action' => 'publish', 'items' => $items]])->toArray();
        self::assertSame([true, true, true], array_column($reply['items'], 'changed'));
        $dates = array_map(static fn (array $row) => $db->fetchOne('SELECT published_at FROM page WHERE id = ?', [$row['id']]), $items);
        self::assertNotNull($dates[0]);
        self::assertSame($db->fetchOne("SELECT published_at FROM page_language_state WHERE page_id = ? AND locale = 'en'", [$items[0]['id']]), $dates[0]);
        self::assertSame('2020-01-01 12:00:00', $dates[1]);
        self::assertSame('2036-01-01 12:00:00', $dates[2]);
    }

    public function testBulkPublishChecksEachDraftAndContinuesAfterRefusal(): void
    {
        $client = $this->editor();
        $listing = $this->create($client, 'publish-list', 'listing');
        $post = $this->create($client, 'publish-post', 'post', $listing['entryId']);
        $page = $this->create($client, 'publish-page');
        $stale = $this->create($client, 'publish-stale');
        $missing = $this->create($client, 'publish-empty');
        self::getContainer()->get(Connection::class)->delete('page_content', ['page_id' => $missing['id']]);
        $items = [];

        foreach ([$missing, $page, $stale, $post] as $row) {
            $check = $client->request('GET', '/api/admin/pages/' . $row['id'] . '/publication-check?locale=en')->toArray();
            $items[] = ['id' => $row['id'], 'version' => $row['version'], 'locale' => 'en', 'revision' => 0, 'checkRevision' => $check['checkRevisions']['en']];
        }
        ++$items[2]['version'];
        $request = ['headers' => ['Origin' => 'http://localhost'], 'json' => ['action' => 'publish', 'items' => $items]];
        $mixed = $request;
        $mixed['json']['items'][1]['locale'] = 'de';
        self::assertSame(422, $client->request('POST', '/api/admin/pages/bulk', $mixed)->getStatusCode());
        $foreign = $request;
        $foreign['headers']['Origin'] = 'https://foreign.invalid';
        self::assertSame(403, $client->request('POST', '/api/admin/pages/bulk', $foreign)->getStatusCode());
        $results = $client->request('POST', '/api/admin/pages/bulk', $request)->toArray()['items'];
        self::assertSame(array_column($items, 'id'), array_column($results, 'id'));
        self::assertSame(['needs_content', null, 'version_conflict', null], array_column($results, 'reason'));
        self::assertSame([false, true, false, true], array_column($results, 'changed'));
        self::assertSame(200, $client->request('GET', '/api/pages/en/publish-page')->getStatusCode());
        self::assertSame(404, $client->request('GET', '/api/pages/de/publish-page')->getStatusCode());
        self::assertSame(404, $client->request('GET', '/api/pages/en/publish-stale')->getStatusCode());
    }

    public function testPageListExpiredMatchesPublishedPagesPastTheirVisibilityEnd(): void
    {
        $client = $this->editor();
        $expired = $this->create($client, 'expiry-ended')['id'];
        $draft = $this->create($client, 'expiry-draft')['id'];
        $this->publish($client, $expired, 'en');
        $this->publish($client, $this->create($client, 'expiry-live')['id'], 'en');
        $db = self::getContainer()->get(Connection::class);
        $db->executeStatement('UPDATE page SET visible_until = ? WHERE id IN (?, ?)', ['2000-01-01 00:00:00', $expired, $draft]);

        $url = '/api/admin/pages?state=expired&search=expiry';
        $list = $client->request('GET', $url)->toArray();
        self::assertSame(1, $list['total']);
        self::assertSame([$expired], array_column($list['items'], 'id'));
        self::assertSame(1, $client->request('GET', $url . '&language=en')->toArray()['total']);
        self::assertSame(0, $client->request('GET', $url . '&language=de')->toArray()['total']);
    }

    public function testListFiltersLanguagesTogetherSearchesEveryStoredTextAndUsesAFallback(): void
    {
        $client = $this->editor();
        $page = $this->create($client, 'searchable');
        $id = $page['id'];
        $this->publish($client, $id, 'en');
        $read = $client->request('GET', '/api/admin/pages?search=stored-needle&locale=fr')->toArray();
        self::assertSame(1, $read['total']);
        self::assertSame($id, $read['items'][0]['id']);
        self::assertSame('en', $read['items'][0]['fallbackLocale']);
        self::assertSame('/en/searchable', $read['items'][0]['path']);
        self::assertStringNotContainsString('stored-needle', json_encode($read, JSON_THROW_ON_ERROR));
        self::assertSame(1, $client->request('GET', '/api/admin/pages?search=searchable&state=draft&language=de')->toArray()['total']);
        self::assertSame(0, $client->request('GET', '/api/admin/pages?search=searchable&state=draft&language=en')->toArray()['total']);
        self::assertSame(1, $client->request('GET', '/api/admin/pages?search=searchable&state=absent&language=fr')->toArray()['total']);
        self::assertSame(0, $client->request('GET', '/api/admin/pages?search=searchable&state=changes')->toArray()['total']);
        self::assertSame('/en/searchable', $client->request('GET', '/api/admin/pages?search=searchable&locale=de')->toArray()['items'][0]['publicUrl']);
        $body = $this->change($page);

        foreach ($body['translations'] as &$translation) {
            if ('en' === $translation['locale']) {
                $translation['title'] = 'Changed searchable';
            }
        }
        unset($translation);
        $saved = $client->request('PUT', '/api/admin/pages/' . $id, ['headers' => ['Origin' => 'http://localhost'], 'json' => $body]);
        self::assertSame(200, $saved->getStatusCode(), $saved->getContent(false));
        self::assertSame(1, $client->request('GET', '/api/admin/pages?state=changes&search=searchable&language=en')->toArray()['total']);

        $this->publish($client, $id, 'en');
        self::assertSame(0, $client->request('GET', '/api/admin/pages?search=searchable&state=changes')->toArray()['total']);
        $current = $client->request('GET', '/api/admin/pages/' . $id)->toArray();
        $content = $client->request('GET', '/api/admin/contents/' . $page['contents'][0]['contentId'])->toArray();
        $content['blocks'][0]['translations']['en']['body'] = 'Changed English body';
        $withContent = $this->change($current);
        $withContent['contents'] = [['contentId' => $content['id'], 'version' => $content['version'], 'name' => $content['name'], 'blocks' => $content['blocks']]];
        self::assertSame(200, $client->request('PUT', '/api/admin/pages/' . $id, ['headers' => ['Origin' => 'http://localhost'], 'json' => $withContent])->getStatusCode());
        self::assertSame(1, $client->request('GET', '/api/admin/pages?search=searchable&state=changes&language=en')->toArray()['total']);
        self::assertSame(200, $client->request('POST', '/api/admin/pages/' . $id . '/languages/fr/state', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['to' => 'not_planned', 'revision' => 0]])->getStatusCode());
        self::assertSame(1, $client->request('GET', '/api/admin/pages?search=searchable&state=not_planned&language=fr')->toArray()['total']);
        self::assertSame(0, $client->request('GET', '/api/admin/pages?search=searchable&state=absent&language=fr')->toArray()['total']);
        $check = $client->request('GET', '/api/admin/pages/' . $id . '/publication-check?locale=de')->toArray();
        self::assertSame(200, $client->request('POST', '/api/admin/pages/' . $id . '/languages/de/state', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['to' => 'scheduled', 'revision' => 0, 'publishAt' => '2035-03-04T11:00:00Z', 'checkRevision' => $check['checkRevisions']['de']]])->getStatusCode());
        self::assertSame(1, $client->request('GET', '/api/admin/pages?search=searchable&state=scheduled&language=de')->toArray()['total']);
        $this->create($client, 'searchable-listing', 'listing');
        self::assertSame(1, $client->request('GET', '/api/admin/pages?search=searchable&type=blog')->toArray()['total']);
        self::assertSame(0, $client->request('GET', '/api/admin/pages?search=searchable&type=post')->toArray()['total']);

        foreach (['title', 'type', 'state', 'changed'] as $sort) {
            self::assertSame(200, $client->request('GET', '/api/admin/pages?sort=' . $sort . '&direction=desc')->getStatusCode());
        }

        foreach (['pageSize=101', 'page=0', 'state[]=draft', 'sort=path', 'language=xx', 'status=trash&state=draft', 'status=trash&language=en'] as $query) {
            self::assertSame(422, $client->request('GET', '/api/admin/pages?' . $query)->getStatusCode());
        }
    }

    public function testTrashKeepsContentsAndRestoresOnlyStartedLanguagesAsDraft(): void
    {
        $client = $this->editor();
        $db = self::getContainer()->get(Connection::class);
        $page = $this->create($client, 'lifecycle');
        $db->update('page', ['published_at' => new \DateTimeImmutable('2026-01-01T00:00:00Z')], ['id' => $page['id']], ['published_at' => \Doctrine\DBAL\Types\Types::DATETIME_IMMUTABLE]);
        $page = $client->request('GET', '/api/admin/pages/' . $page['id'])->toArray();
        $id = $page['id'];
        $content = $page['contents'][0]['contentId'];
        $this->publish($client, $id, 'en');
        $this->publish($client, $id, 'de');
        self::assertSame(200, $client->request('POST', '/api/admin/pages/' . $id . '/languages/fr/state', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['to' => 'not_planned', 'revision' => 0]])->getStatusCode());
        $beforeStates = array_column($db->fetchAllAssociative('SELECT * FROM page_language_state WHERE page_id = ?', [$id]), null, 'locale');
        $shared = $this->create($client, 'shared-use', content: $content);
        $this->publish($client, $shared['id'], 'en');
        self::assertSame(2, $client->request('GET', '/api/admin/contents/' . $content)->toArray()['usedOnCount']);
        $response = $this->action($client, $id, 'trash', $page['version']);
        self::assertSame(200, $response->getStatusCode());
        self::assertTrue($response->toArray()['changed']);

        foreach (['en', 'de'] as $locale) {
            self::assertSame(410, $client->request('GET', '/api/pages/' . $locale . '/lifecycle')->getStatusCode());
        }
        self::assertSame(200, $client->request('GET', '/api/pages/en/shared-use')->getStatusCode());
        self::assertSame(1, $client->request('GET', '/api/admin/contents/' . $content)->toArray()['usedOnCount']);
        $trashed = $client->request('GET', '/api/admin/pages/' . $id)->toArray();
        self::assertTrue($trashed['trashed']);
        self::assertSame(422, $client->request('PUT', '/api/admin/pages/' . $id, ['headers' => ['Origin' => 'http://localhost'], 'json' => $this->change($trashed)])->getStatusCode());
        self::assertSame(1, $client->request('GET', '/api/admin/pages?status=trash&search=lifecycle')->toArray()['total']);
        self::assertSame(1, $client->request('GET', '/api/admin/pages?status=trash&search=lifecycle&type=page')->toArray()['total']);
        self::assertSame(0, $client->request('GET', '/api/admin/pages?status=trash&search=lifecycle&type=post')->toArray()['total']);
        $restoration = $client->request('POST', '/api/admin/pages/bulk', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['action' => 'restore', 'items' => [['id' => $id, 'publicationRevision' => $trashed['publicationRevision'], 'version' => $trashed['version']]]]])->toArray();
        self::assertTrue($restoration['items'][0]['changed']);
        $restored = $client->request('GET', '/api/admin/pages/' . $id)->toArray();
        self::assertSame(['en' => 'draft', 'de' => 'draft', 'pl' => 'absent', 'fr' => 'not_planned', 'es' => 'absent', 'nl' => 'absent', 'it' => 'absent'], array_column($restored['languages'], 'state', 'locale'));
        $afterStates = array_column($db->fetchAllAssociative('SELECT * FROM page_language_state WHERE page_id = ?', [$id]), null, 'locale');

        foreach (['de', 'en'] as $locale) {
            self::assertSame($beforeStates[$locale]['draft_snapshot_id'], $afterStates[$locale]['draft_snapshot_id']);
            self::assertNull($afterStates[$locale]['published_snapshot_id']);
            self::assertNull($afterStates[$locale]['publish_at']);
            self::assertNull($afterStates[$locale]['release_plan']);
            self::assertNull($afterStates[$locale]['publish_failure']);
        }
        self::assertSame($beforeStates['fr'], $afterStates['fr']);
        self::assertSame($page['publishedAt'], $restored['publishedAt']);
        self::assertSame(404, $client->request('GET', '/api/pages/en/lifecycle')->getStatusCode());
        self::assertSame($content, $db->fetchOne('SELECT id FROM content WHERE id = ?', [$content]));
        self::assertSame(409, $this->action($client, $id, 'delete', $restored['version'])->getStatusCode());
        self::assertSame(200, $this->action($client, $id, 'trash', $restored['version'])->getStatusCode());
        $deletion = $client->request('POST', '/api/admin/pages/bulk', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['action' => 'delete', 'items' => [['id' => $id, 'publicationRevision' => $restored['publicationRevision'], 'version' => $restored['version'] + 1]]]])->toArray();
        self::assertTrue($deletion['items'][0]['changed']);

        foreach (['page', 'page_translation', 'page_language_state', 'page_snapshot', 'page_path', 'page_content', 'page_public_content'] as $table) {
            self::assertSame(0, (int) $db->fetchOne('SELECT COUNT(*) FROM ' . $table . ' WHERE ' . ('page' === $table ? 'id' : 'page_id') . ' = ?', [$id]));
        }
        self::assertSame($content, $db->fetchOne('SELECT id FROM content WHERE id = ?', [$content]));
        self::assertSame(200, $client->request('GET', '/api/pages/en/shared-use')->getStatusCode());
    }

    public function testFormerAddressesRedirectInOneExtraReadAndStopWhenWithdrawnOrTrashed(): void
    {
        $client = $this->editor();
        $page = $this->create($client, 'old-address');

        foreach (['en', 'de'] as $locale) {
            $this->publish($client, $page['id'], $locale);
        }
        $body = $this->change($page);

        foreach ($body['translations'] as &$translation) {
            $translation['slug'] = 'new-address';
        }
        unset($translation);
        $url = '/api/admin/pages/' . $page['id'];
        $unconfirmed = $client->request('PUT', $url, ['headers' => ['Origin' => 'http://localhost'], 'json' => $body]);
        self::assertSame(409, $unconfirmed->getStatusCode());
        self::assertSame('paths_change', $unconfirmed->toArray(false)['code']);
        self::assertCount(2, $unconfirmed->toArray(false)['paths']);
        $saved = $client->request('PUT', $url, ['headers' => ['Origin' => 'http://localhost'], 'json' => [...$body, 'confirmPaths' => true]])->toArray();
        self::assertSame(['/de/old-address'], $saved['translations'][0]['formerPaths']);

        foreach (['en', 'de'] as $locale) {
            $kernel = self::$kernel;
            self::assertInstanceOf(ContentV4Kernel::class, $kernel);
            $counter = $kernel->queryCounter();
            $counter->queries = 0;
            $redirect = self::getContainer()->get(PageReader::class)->byPath($locale, 'old-address');
            self::assertSame(2, $counter->queries, 'One current-path miss plus one former-path lookup.');
            self::assertSame('/' . $locale . '/new-address', $redirect?->redirectTo);
            self::assertSame([], $redirect?->contents);
        }
        $bulk = $client->request('POST', '/api/admin/pages/bulk', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['action' => 'withdraw', 'items' => [['id' => $page['id'], 'publicationRevision' => $saved['publicationRevision'], 'version' => $saved['version']]]]])->toArray();
        self::assertTrue($bulk['items'][0]['changed']);
        self::assertSame(404, $client->request('GET', '/api/pages/en/old-address')->getStatusCode());
        $this->publish($client, $page['id'], 'en');
        self::assertSame('/en/new-address', $client->request('GET', '/api/pages/en/old-address')->toArray()['redirectTo']);
        $active = $client->request('GET', $url)->toArray();
        self::assertSame(200, $this->action($client, $page['id'], 'trash', $active['version'])->getStatusCode());
        self::assertSame(410, $client->request('GET', '/api/pages/en/old-address')->getStatusCode());
        self::assertSame(200, $this->action($client, $page['id'], 'restore', $active['version'] + 1)->getStatusCode());
        $this->publish($client, $page['id'], 'en');
        self::assertSame('/en/new-address', $client->request('GET', '/api/pages/en/old-address')->toArray()['redirectTo']);
        $replacement = $this->create($client, 'old-address');
        $this->publish($client, $replacement['id'], 'en');
        self::assertSame($replacement['id'], $client->request('GET', '/api/pages/en/old-address')->toArray()['id']);
        self::assertArrayNotHasKey('redirectTo', $client->request('GET', '/api/pages/en/old-address')->toArray());
        $home = $client->request('GET', '/api/pages/en/')->toArray();
        self::getContainer()->get(Connection::class)->insert('page_path', ['page_id' => $home['id'], 'locale' => 'en', 'path' => 'former-home', 'path_key' => hash('sha256', 'former-home'), 'current' => false], ['current' => \Doctrine\DBAL\Types\Types::BOOLEAN]);
        self::assertSame('/en', $client->request('GET', '/api/pages/en/former-home')->toArray()['redirectTo']);
    }

    public function testRestoreCollisionIsAtomicAndNamesTheCurrentOwner(): void
    {
        $client = $this->editor();
        $page = $this->create($client, 'taken-address');
        self::assertSame(200, $this->action($client, $page['id'], 'trash', $page['version'])->getStatusCode());
        $other = $this->create($client, 'taken-address');
        $trash = $client->request('GET', '/api/admin/pages?status=trash&search=taken-address&locale=en')->toArray();
        self::assertSame('/en/taken-address', $trash['items'][0]['path']);
        $editor = $client->request('GET', '/api/admin/pages/' . $page['id'])->toArray();
        self::assertSame('/de/taken-address', $editor['translations'][0]['path']);
        $db = self::getContainer()->get(Connection::class);
        $before = $db->fetchAllAssociative('SELECT * FROM page_language_state WHERE page_id = ? ORDER BY locale', [$page['id']]);
        $response = $this->action($client, $page['id'], 'restore', $page['version'] + 1);
        self::assertSame(409, $response->getStatusCode());
        $problem = $response->toArray(false);
        self::assertSame('route_collision', $problem['code']);
        self::assertSame($other['id'], $problem['pageId']);
        self::assertSame('Taken-address', $problem['pageTitle']);
        self::assertSame($before, $db->fetchAllAssociative('SELECT * FROM page_language_state WHERE page_id = ? ORDER BY locale', [$page['id']]));
        self::assertTrue((bool) $db->fetchOne('SELECT trashed FROM page WHERE id = ?', [$page['id']]));
    }

    public function testDeletingATrashedListingPromotesItsPublicPostsOnlyAfterPathConfirmation(): void
    {
        $client = $this->editor();
        $listing = $this->create($client, 'listing-parent', 'listing');
        $post = $this->create($client, 'child-post', 'post', $listing['entryId']);
        $this->publish($client, $listing['id'], 'en');
        $this->publish($client, $post['id'], 'en');
        $ordinary = $this->create($client, 'ordinary-parent');

        foreach ([null, $ordinary['entryId']] as $parent) {
            $move = $this->move($client, $post['entryId'], $parent);
            self::assertSame(422, $move->getStatusCode());
            self::assertSame('listing_required', $move->toArray(false)['violations'][0]['code']);
            self::assertSame($listing['entryId'], self::getContainer()->get(Connection::class)->fetchOne('SELECT parent_id FROM tree_node WHERE id = ?', [$post['entryId']]));

            $state = $client->request('GET', '/api/admin/structure')->toArray();
            $db = self::getContainer()->get(Connection::class);
            $before = $db->fetchAllAssociative('SELECT * FROM tree_node ORDER BY id');
            $save = $client->request('PUT', '/api/admin/structure/' . $post['entryId'], ['headers' => ['Origin' => 'http://localhost'], 'json' => ['revision' => $state['revision'], 'labels' => ['en' => 'Child post'], 'target' => ['type' => 'managed', 'value' => $post['id']], 'visible' => false, 'newTab' => false, 'parentId' => $parent, 'confirmPaths' => true]]);
            self::assertSame(422, $save->getStatusCode(), $save->getContent(false));
            self::assertSame('listing_required', $save->toArray(false)['violations'][0]['code']);
            self::assertSame($before, $db->fetchAllAssociative('SELECT * FROM tree_node ORDER BY id'));
            self::assertSame($state, $client->request('GET', '/api/admin/structure')->toArray());
        }
        self::assertSame(200, $this->action($client, $listing['id'], 'trash', $listing['version'])->getStatusCode());
        self::assertSame(200, $client->request('GET', '/api/pages/en/listing-parent/child-post')->getStatusCode());
        $version = $listing['version'] + 1;
        $refused = $this->action($client, $listing['id'], 'delete', $version);
        self::assertSame(409, $refused->getStatusCode());
        self::assertSame([['locale' => 'en', 'from' => '/en/listing-parent/child-post', 'to' => '/en/child-post']], $refused->toArray(false)['paths']);
        self::assertSame(200, $this->action($client, $listing['id'], 'delete', $version, true)->getStatusCode());
        $db = self::getContainer()->get(Connection::class);
        self::assertFalse($db->fetchOne('SELECT id FROM page WHERE id = ?', [$listing['id']]));
        self::assertNull($db->fetchOne('SELECT parent_id FROM tree_node WHERE id = ?', [$post['entryId']]));
        self::assertSame(200, $client->request('GET', '/api/pages/en/child-post')->getStatusCode());
        self::assertSame(200, $this->move($client, $ordinary['entryId'], null)->getStatusCode());
        self::assertSame('/en/child-post', $client->request('GET', '/api/pages/en/listing-parent/child-post')->toArray()['redirectTo']);
        self::assertSame(1, (int) $db->fetchOne('SELECT COUNT(*) FROM content WHERE id = ?', [$post['contents'][0]['contentId']]));
    }

    public function testBulkRestoreContinuesAfterAnAddressCollisionRollsBack(): void
    {
        $client = $this->editor();
        $taken = $this->create($client, 'bulk-taken');
        $valid = $this->create($client, 'bulk-valid');

        foreach ([$taken, $valid] as $page) {
            self::assertSame(200, $this->action($client, $page['id'], 'trash', $page['version'])->getStatusCode());
        }
        $owner = $this->create($client, 'bulk-taken');
        $items = array_map(static fn (array $page): array => ['id' => $page['id'], 'publicationRevision' => $page['publicationRevision'], 'version' => $page['version'] + 1], [$taken, $valid]);
        $results = $client->request('POST', '/api/admin/pages/bulk', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['action' => 'restore', 'items' => $items]])->toArray()['items'];
        self::assertSame([false, true], array_column($results, 'changed'));
        self::assertSame(['route_collision', null], array_column($results, 'reason'));
        self::assertSame($owner['id'], $results[0]['pageId']);
        self::assertTrue($client->request('GET', '/api/admin/pages/' . $taken['id'])->toArray()['trashed']);
        self::assertFalse($client->request('GET', '/api/admin/pages/' . $valid['id'])->toArray()['trashed']);
        self::assertSame($items[0]['version'], $client->request('GET', '/api/admin/pages/' . $taken['id'])->toArray()['version']);
        self::assertSame($items[1]['version'] + 1, $client->request('GET', '/api/admin/pages/' . $valid['id'])->toArray()['version']);
    }

    /** @return list<array{bool}> */
    public static function bulkDeleteConfirmations(): array
    {
        return [[false], [true]];
    }

    #[\PHPUnit\Framework\Attributes\DataProvider('bulkDeleteConfirmations')]
    public function testBulkDeleteContinuesAfterPathRefusalAndConfirmationChangesEverySelectedPage(bool $confirm): void
    {
        $client = $this->editor();
        $parent = $this->create($client, 'bulk-parent', 'listing');
        $child = $this->create($client, 'bulk-child', 'post', $parent['entryId']);
        $this->publish($client, $child['id'], 'en');
        $one = $this->create($client, 'bulk-leaf-one');
        $two = $this->create($client, 'bulk-leaf-two');
        $items = array_map(static fn (array $page): array => ['id' => $page['id'], 'publicationRevision' => $page['publicationRevision'], 'version' => $page['version'] + 1], [$parent, $one, $two]);

        foreach ([$parent, $one, $two] as $page) {
            self::assertSame(200, $this->action($client, $page['id'], 'trash', $page['version'])->getStatusCode());
        }
        $db = self::getContainer()->get(Connection::class);

        if ($confirm) {
            $results = $client->request('POST', '/api/admin/pages/bulk', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['action' => 'delete', 'items' => $items, 'confirmPaths' => true]])->toArray()['items'];
            self::assertSame([true, true, true], array_column($results, 'changed'));
            self::assertSame([null, null, null], array_column($results, 'reason'));
            self::assertSame(0, (int) $db->fetchOne('SELECT COUNT(*) FROM page WHERE id IN (?, ?, ?)', [$parent['id'], $one['id'], $two['id']]));
            self::assertNull($db->fetchOne('SELECT parent_id FROM tree_node WHERE id = ?', [$child['entryId']]));
            self::assertSame(200, $client->request('GET', '/api/pages/en/bulk-child')->getStatusCode());

            return;
        }
        $results = $client->request('POST', '/api/admin/pages/bulk', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['action' => 'delete', 'items' => $items]])->toArray()['items'];
        self::assertSame([false, true, true], array_column($results, 'changed'));
        self::assertSame(['paths_change', null, null], array_column($results, 'reason'));
        self::assertSame([['locale' => 'en', 'from' => '/en/bulk-parent/bulk-child', 'to' => '/en/bulk-child']], $results[0]['paths']);
        self::assertSame($parent['entryId'], $db->fetchOne('SELECT parent_id FROM tree_node WHERE id = ?', [$child['entryId']]));
        self::assertSame($items[0]['version'], (int) $db->fetchOne('SELECT version FROM page WHERE id = ?', [$parent['id']]));
        self::assertFalse($db->fetchOne('SELECT id FROM page WHERE id IN (?, ?)', [$one['id'], $two['id']]));
        // Only the refused parent changes on retry; already deleted leaves are reported accurately.
        $confirmed = $client->request('POST', '/api/admin/pages/bulk', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['action' => 'delete', 'items' => $items, 'confirmPaths' => true]])->toArray()['items'];
        self::assertSame([true, false, false], array_column($confirmed, 'changed'));
        self::assertSame([null, 'not_found', 'not_found'], array_column($confirmed, 'reason'));
        self::assertSame(0, (int) $db->fetchOne('SELECT COUNT(*) FROM page WHERE id IN (?, ?, ?)', [$parent['id'], $one['id'], $two['id']]));
        self::assertNull($db->fetchOne('SELECT parent_id FROM tree_node WHERE id = ?', [$child['entryId']]));
        self::assertSame(200, $client->request('GET', '/api/pages/en/bulk-child')->getStatusCode());
    }

    public function testBulkMixedOutcomesPermissionsVersionsOriginAndPermanentDeletePasswordGate(): void
    {
        $all = ['admin.access', 'page.read', 'page.write', 'page.delete', 'page.publish', 'content.read', 'content.write'];
        $actions = $all;
        $limited = self::createStub(PermissionCatalog::class);
        $limited->method('actionsFor')->willReturnCallback(static function () use (&$actions): array { return $actions; });
        $client = $this->editor($limited);
        $one = $this->create($client, 'bulk-one');
        $two = $this->create($client, 'bulk-two');
        $items = [['publicationRevision' => $one['publicationRevision'], 'id' => $one['id'], 'version' => $one['version']], ['publicationRevision' => $two['publicationRevision'], 'id' => $two['id'], 'version' => $two['version'] + 1], ['publicationRevision' => $one['publicationRevision'], 'id' => Uuid::v7()->toRfc4122(), 'version' => 1]];
        $url = '/api/admin/pages/bulk';
        $body = ['action' => 'trash', 'items' => $items];
        self::assertSame(403, $client->request('POST', $url, ['headers' => ['Origin' => 'https://foreign.invalid'], 'json' => $body])->getStatusCode());
        self::assertFalse($client->request('GET', '/api/admin/pages/' . $one['id'])->toArray()['trashed']);
        $result = $client->request('POST', $url, ['headers' => ['Origin' => 'http://localhost'], 'json' => $body])->toArray()['items'];
        self::assertSame([true, false, false], array_column($result, 'changed'));
        self::assertSame([null, 'version_conflict', 'not_found'], array_column($result, 'reason'));
        self::assertFalse($client->request('GET', '/api/admin/pages/' . $two['id'])->toArray()['trashed']);
        $this->publish($client, $two['id'], 'en');
        $actions = array_values(array_diff($all, ['page.publish']));
        $current = $client->request('GET', '/api/admin/pages/' . $two['id'])->toArray();
        $withdraw = $client->request('POST', $url, ['headers' => ['Origin' => 'http://localhost'], 'json' => ['action' => 'withdraw', 'items' => [['id' => $two['id'], 'publicationRevision' => $current['publicationRevision'], 'version' => $two['version']]]]])->toArray();
        self::assertSame('forbidden', $withdraw['items'][0]['reason']);
        self::assertSame('published', $client->request('GET', '/api/admin/pages/' . $two['id'] . '/languages')->toArray()['languages'][0]['state']);
        $deleteActive = $client->request('POST', $url, ['headers' => ['Origin' => 'http://localhost'], 'json' => ['action' => 'delete', 'items' => [['id' => $two['id'], 'publicationRevision' => $current['publicationRevision'], 'version' => $two['version']]]]])->toArray();
        self::assertSame('state_conflict', $deleteActive['items'][0]['reason']);
        self::assertFalse($client->request('GET', '/api/admin/pages/' . $two['id'])->toArray()['trashed']);
        $actions = array_values(array_diff($all, ['page.delete', 'page.publish']));

        foreach (['trash', 'restore', 'delete', 'withdraw'] as $action) {
            $result = $client->request('POST', $url, ['headers' => ['Origin' => 'http://localhost'], 'json' => ['action' => $action, 'items' => [$items[1]]]])->toArray()['items'];
            self::assertSame('forbidden', $result[0]['reason']);
        }
        self::assertSame(403, $this->action($client, $two['id'], 'trash', $two['version'])->getStatusCode());
        self::assertSame(403, $client->request('GET', '/api/admin/pages?status=trash')->getStatusCode());
        self::assertSame(0, $client->request('GET', '/api/admin/pages')->toArray()['trashTotal']);
        $actions = $all;
        self::staff('n5-remembered@example.invalid');
        self::assertSame(200, $client->request('POST', '/api/login', ['headers' => ['Origin' => 'http://localhost'], 'json' => self::credentials('n5-remembered@example.invalid', override: ['remember' => true])])->getStatusCode());
        $client->getKernelBrowser()->getCookieJar()->expire('__Host-bx_session', '/', 'localhost');
        $gated = $this->action($client, $one['id'], 'delete', $one['version'] + 1);
        self::assertSame(403, $gated->getStatusCode());
        self::assertSame('password_confirmation_required', $gated->toArray(false)['code']);
        $bulk = $client->request('POST', $url, ['headers' => ['Origin' => 'http://localhost'], 'json' => ['action' => 'delete', 'items' => [['id' => $one['id'], 'publicationRevision' => $one['publicationRevision'], 'version' => $one['version'] + 1]]]]);
        self::assertSame(403, $bulk->getStatusCode());
        self::assertSame('password_confirmation_required', $bulk->toArray(false)['code']);
        self::assertTrue($client->request('GET', '/api/admin/pages/' . $one['id'])->toArray()['trashed']);
    }

    public function testBlockSearchMatchesValuesAndUnicodeButNeverLeaksContentThroughCounts(): void
    {
        $actions = ['admin.access', 'page.read', 'page.write', 'page.delete', 'page.publish', 'content.read', 'content.write'];
        $catalog = self::createStub(PermissionCatalog::class);
        $catalog->method('actionsFor')->willReturnCallback(static function () use (&$actions): array { return $actions; });
        $client = $this->editor($catalog);

        foreach (['category', 'tag'] as $term) {
            self::assertSame(403, $client->request('GET', '/api/admin/pages?type=post&' . $term . '=' . Uuid::v7()->toRfc4122())->getStatusCode());
        }
        $page = $this->create($client, 'unicode-search');
        $body = $this->change($page);
        $body['translations'][0]['title'] = 'Über uns';
        self::assertSame(200, $client->request('PUT', '/api/admin/pages/' . $page['id'], ['headers' => ['Origin' => 'http://localhost'], 'json' => $body])->getStatusCode());
        self::assertSame($page['id'], $client->request('GET', '/api/admin/pages?search=%C3%BCber')->toArray()['items'][0]['id']);
        $block = self::getContainer()->get(Connection::class)->fetchOne('SELECT block_id FROM content_block WHERE content_id = ?', [$page['contents'][0]['contentId']]);

        foreach (['body', 'alt', 'text', substr((string) $block, -12)] as $needle) {
            self::assertSame(0, $client->request('GET', '/api/admin/pages?search=' . $needle)->toArray()['total'], $needle);
        }
        self::assertSame(1, $client->request('GET', '/api/admin/pages?search=stored-needle')->toArray()['total']);
        $db = self::getContainer()->get(Connection::class);
        $db->update('content', ['trashed' => true], ['id' => $page['contents'][0]['contentId']], ['trashed' => \Doctrine\DBAL\Types\Types::BOOLEAN]);
        $trashed = $client->request('GET', '/api/admin/pages?search=stored-needle')->toArray();
        self::assertSame(0, $trashed['total']);
        self::assertSame([], $trashed['items']);
        self::assertSame($page['id'], $client->request('GET', '/api/admin/pages?search=%C3%BCber')->toArray()['items'][0]['id']);
        $db->update('content', ['trashed' => false], ['id' => $page['contents'][0]['contentId']], ['trashed' => \Doctrine\DBAL\Types\Types::BOOLEAN]);
        self::assertSame(1, $client->request('GET', '/api/admin/pages?search=stored-needle')->toArray()['total']);
        $actions = array_values(array_diff($actions, ['content.read']));
        $hidden = $client->request('GET', '/api/admin/pages?search=stored-needle')->toArray();
        self::assertSame(0, $hidden['total']);
        self::assertSame([], $hidden['items']);
        self::assertSame(1, $client->request('GET', '/api/admin/pages?search=%C3%BCber')->toArray()['total']);
    }

    public function testDescendantWarningIgnoresLinksGroupsAndTrashedPages(): void
    {
        $client = $this->editor();
        $parent = $this->create($client, 'warning-parent');
        $group = '';

        foreach (['group', 'link'] as $kind) {
            $state = $client->request('GET', '/api/admin/structure')->toArray();
            $response = $client->request('POST', '/api/admin/structure', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['revision' => $state['revision'], 'routesRevision' => $state['routesRevision'], 'kind' => $kind, 'labels' => ['en' => ucfirst($kind), 'de' => ucfirst($kind)], 'parentId' => $parent['entryId'], 'visible' => true, 'newTab' => false, 'target' => ['type' => $kind, 'value' => 'link' === $kind ? 'https://example.invalid' : '']]]);
            self::assertSame(200, $response->getStatusCode(), $response->getContent(false));

            if ('group' === $kind) {
                $group = $response->toArray()['selectedId'];
            }
        }
        $this->assertDescendantFlag($client, $parent['id'], false);
        $child = $this->create($client, 'warning-child', parent: $group);
        $this->assertDescendantFlag($client, $parent['id'], true);
        self::assertSame(200, $this->action($client, $child['id'], 'trash', $child['version'])->getStatusCode());
        $this->assertDescendantFlag($client, $parent['id'], false);
        self::assertSame(200, $this->action($client, $child['id'], 'restore', $child['version'] + 1)->getStatusCode());
        $this->assertDescendantFlag($client, $parent['id'], true);
        $listing = $this->create($client, 'warning-listing', 'listing', $group);
        $post = $this->create($client, 'warning-post', 'post', $listing['entryId']);
        self::assertSame(200, $this->action($client, $child['id'], 'trash', $child['version'] + 2)->getStatusCode());
        $this->assertDescendantFlag($client, $parent['id'], true);
        self::assertSame(200, $this->action($client, $listing['id'], 'trash', $listing['version'])->getStatusCode());
        $this->assertDescendantFlag($client, $parent['id'], true);
        self::assertSame(200, $this->action($client, $post['id'], 'trash', $post['version'])->getStatusCode());
        $this->assertDescendantFlag($client, $parent['id'], false);
    }

    public function testListingRemainsSaveableThroughMemberTrashRestoreAndPermanentDeletion(): void
    {
        $client = $this->editor();
        $listing = $this->create($client, 'member-listing', 'listing');
        $post = $this->create($client, 'member-post', 'post', $listing['entryId']);
        $url = '/api/admin/pages/' . $listing['id'];
        $listing = $client->request('PUT', $url, ['headers' => ['Origin' => 'http://localhost'], 'json' => [...$this->change($listing), 'members' => [$post['id']]]])->toArray();
        $this->publish($client, $listing['id'], 'en');
        $this->publish($client, $post['id'], 'en');
        $this->assertDescendantFlag($client, $listing['id'], true);
        self::assertSame(200, $this->action($client, $post['id'], 'trash', $post['version'])->getStatusCode());
        $this->assertDescendantFlag($client, $listing['id'], false);
        $listing = $client->request('PUT', $url, ['headers' => ['Origin' => 'http://localhost'], 'json' => $this->change($listing)])->toArray();
        self::assertSame([$post['id']], $listing['members']);
        self::assertSame(0, $client->request('GET', '/api/pages/en/member-listing')->toArray()['total']);
        self::assertSame(200, $this->action($client, $post['id'], 'restore', $post['version'] + 1)->getStatusCode());
        $this->publish($client, $post['id'], 'en');
        self::assertSame($post['id'], $client->request('GET', '/api/pages/en/member-listing')->toArray()['children'][0]['id']);
        self::assertSame(200, $this->action($client, $post['id'], 'trash', $post['version'] + 2)->getStatusCode());
        self::assertSame(200, $this->action($client, $post['id'], 'delete', $post['version'] + 3)->getStatusCode());
        $saved = $client->request('PUT', $url, ['headers' => ['Origin' => 'http://localhost'], 'json' => $this->change($listing)]);
        self::assertSame(200, $saved->getStatusCode(), $saved->getContent(false));
        self::assertSame([], $saved->toArray()['members']);
    }

    public function testSavedSelectionsRespectTheCurrentBlogSwitch(): void
    {
        $client = $this->editor();
        $headers = ['Origin' => 'http://localhost'];
        $listing = $this->create($client, 'switch-list', 'listing');
        $post = $this->create($client, 'switch-post', 'post', $listing['entryId']);
        $live = $this->create($client, 'switch-live', 'post', $listing['entryId']);
        $page = $this->create($client, 'switch-page');
        $ids = [$post['id'], $live['id']];
        $listing = $client->request('PUT', '/api/admin/pages/' . $listing['id'], ['headers' => $headers, 'json' => [...$this->change($listing), 'members' => $ids]])->toArray();

        foreach ($ids as $id) {
            $this->publish($client, $id, 'en');
        }
        $version = $client->request('GET', '/api/admin/pages/' . $post['id'])->toArray()['version'];
        self::assertTrue($this->action($client, $post['id'], 'trash', $version)->toArray()['changed']);
        $trash = $client->request('GET', '/api/admin/pages?type=post&status=trash&search=switch-post')->toArray()['items'][0];
        self::assertSame($post['id'], $trash['id']);
        $active = $client->request('GET', '/api/admin/pages?type=post&search=switch-live')->toArray()['items'][0];
        self::assertSame($live['id'], $active['id']);
        $bulk = static fn (string $action, array $rows): array => $client->request('POST', '/api/admin/pages/bulk', ['headers' => $headers, 'json' => [
            'action' => $action, 'items' => array_map(static fn (array $row): array => ['id' => $row['id'], 'version' => $row['version'], 'publicationRevision' => $row['publicationRevision']], $rows),
        ]])->toArray()['items'];

        $db = self::getContainer()->get(Connection::class);
        $stored = static fn (): array => [
            'posts'        => $db->fetchAllAssociative('SELECT * FROM page WHERE id IN (?, ?) ORDER BY id', $ids),
            'translations' => $db->fetchAllAssociative('SELECT * FROM page_translation WHERE page_id IN (?, ?) ORDER BY page_id, locale', $ids),
            'states'       => $db->fetchAllAssociative('SELECT * FROM page_language_state WHERE page_id IN (?, ?) ORDER BY page_id, locale', $ids),
            'snapshots'    => $db->fetchAllAssociative('SELECT * FROM page_snapshot WHERE page_id IN (?, ?) ORDER BY id', $ids),
            'members'      => $db->fetchOne('SELECT members FROM page WHERE id = ?', [$listing['id']]),
        ];
        $before = $stored();
        self::assertNotEmpty($before['snapshots']);
        self::assertSame($ids, json_decode((string) $before['members'], true, 8, JSON_THROW_ON_ERROR));
        $gate = self::getContainer()->get(\App\Core\Shared\Application\ModuleGate::class);
        $gate->change(\App\Core\Shared\Module\ModuleRegistry::BLOG, false, cascade: true);

        foreach (['delete' => $trash, 'restore' => $trash, 'trash' => $active, 'withdraw' => $active] as $action => $row) {
            self::assertSame([['id' => $row['id'], 'changed' => false, 'reason' => 'not_found']], $bulk($action, [$row]), $action);

            if ('withdraw' !== $action) {
                self::assertSame(404, $this->action($client, $row['id'], $action, $row['version'], selectedRevision: $row['publicationRevision'])->getStatusCode(), $action);
            }
        }
        $mixed = $bulk('trash', [$listing, $page]);
        self::assertSame(['not_found', null], array_column($mixed, 'reason'));
        self::assertSame([false, true], array_column($mixed, 'changed'));
        self::assertSame($before, $stored());

        $gate->change(\App\Core\Shared\Module\ModuleRegistry::BLOG, true);
        self::assertTrue($bulk('withdraw', [$active])[0]['changed']);
        self::assertTrue($bulk('delete', [$trash])[0]['changed']);
        self::assertFalse($db->fetchOne('SELECT id FROM page WHERE id = ?', [$post['id']]));
    }

    public function testBulkLeafDeletionKeepsSurvivingPathsAndMembershipsAfterARefusedItem(): void
    {
        $client = $this->editor();
        $listing = $this->create($client, 'bulk-members', 'listing');
        $one = $this->create($client, 'member-one', 'post', $listing['entryId']);
        $two = $this->create($client, 'member-two', 'post', $listing['entryId']);
        $three = $this->create($client, 'member-three', 'post', $listing['entryId']);
        $client->request('PUT', '/api/admin/pages/' . $listing['id'], ['headers' => ['Origin' => 'http://localhost'], 'json' => [...$this->change($listing), 'members' => [$one['id'], $two['id'], $three['id']]]])->toArray();
        $items = array_map(static fn (array $page): array => ['id' => $page['id'], 'publicationRevision' => $page['publicationRevision'], 'version' => $page['version']], [$one, $two, $three]);
        $bulk = '/api/admin/pages/bulk';
        $trashed = $client->request('POST', $bulk, ['headers' => ['Origin' => 'http://localhost'], 'json' => ['action' => 'trash', 'items' => $items]])->toArray()['items'];
        self::assertSame([true, true, true], array_column($trashed, 'changed'));
        $db = self::getContainer()->get(Connection::class);
        $paths = $db->fetchAllAssociative('SELECT * FROM page_path WHERE page_id IN (?, ?) ORDER BY page_id, locale, path', [$listing['id'], $two['id']]);
        ++$items[0]['version'];
        ++$items[2]['version'];
        $deleted = $client->request('POST', $bulk, ['headers' => ['Origin' => 'http://localhost'], 'json' => ['action' => 'delete', 'items' => $items]])->toArray()['items'];
        self::assertSame([true, false, true], array_column($deleted, 'changed'), json_encode($deleted, JSON_THROW_ON_ERROR));
        self::assertSame([null, 'version_conflict', null], array_column($deleted, 'reason'));
        self::assertSame([$two['id']], $client->request('GET', '/api/admin/pages/' . $listing['id'])->toArray()['members']);
        self::assertSame($paths, $db->fetchAllAssociative('SELECT * FROM page_path WHERE page_id IN (?, ?) ORDER BY page_id, locale, path', [$listing['id'], $two['id']]));
        self::assertFalse($db->fetchOne('SELECT id FROM page WHERE id IN (?, ?)', [$one['id'], $three['id']]));
        self::assertSame(0, (int) $db->fetchOne('SELECT COUNT(*) FROM page_path WHERE page_id IN (?, ?)', [$one['id'], $three['id']]));
        self::assertSame(3, (int) $db->fetchOne('SELECT COUNT(*) FROM content WHERE id IN (?, ?, ?)', [$one['contents'][0]['contentId'], $two['contents'][0]['contentId'], $three['contents'][0]['contentId']]));
    }

    public function testStatusSortRanksTheVisibleStartedStatesInBothDirections(): void
    {
        $client = $this->editor();
        $absent = $this->create($client, 'status-order-absent');
        $draft = $this->create($client, 'status-order-draft');
        $scheduled = $this->create($client, 'status-order-scheduled');
        $changes = $this->create($client, 'status-order-changes');
        $published = $this->create($client, 'status-order-published');
        $db = self::getContainer()->get(Connection::class);
        $db->delete('page_translation', ['page_id' => $absent['id']]);
        $this->publish($client, $published['id'], 'en');
        $this->publish($client, $changes['id'], 'en');
        $body = $this->change($changes);
        $body['translations'][1]['title'] = 'Status-order-changes edited';
        self::assertSame(200, $client->request('PUT', '/api/admin/pages/' . $changes['id'], ['headers' => ['Origin' => 'http://localhost'], 'json' => $body])->getStatusCode());
        $check = $client->request('GET', '/api/admin/pages/' . $scheduled['id'] . '/publication-check?locale=en')->toArray();
        self::assertSame(200, $client->request('POST', '/api/admin/pages/' . $scheduled['id'] . '/languages/en/state', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['to' => 'scheduled', 'revision' => 0, 'publishAt' => '2035-03-04T11:00:00Z', 'checkRevision' => $check['checkRevisions']['en']]])->getStatusCode());
        $ids = [$published['id'], $changes['id'], $scheduled['id'], $draft['id'], $absent['id']];
        // Restrict the fixture without needing a title for the never-started page.
        $all = $client->request('GET', '/api/admin/pages?sort=state&direction=asc&pageSize=100')->toArray()['items'];
        self::assertSame($ids, array_values(array_intersect(array_column($all, 'id'), $ids)));
        $all = $client->request('GET', '/api/admin/pages?sort=state&direction=desc&pageSize=100')->toArray()['items'];
        self::assertSame(array_reverse($ids), array_values(array_intersect(array_column($all, 'id'), $ids)));
    }

    public function testRepeatedUnchangedSavesReuseDraftSnapshotsAndTheirPublicationDigest(): void
    {
        $client = $this->editor();
        $page = $this->create($client, 'snapshot-stability');
        $this->publish($client, $page['id'], 'en');
        $db = self::getContainer()->get(Connection::class);
        $counts = [(int) $db->fetchOne('SELECT COUNT(*) FROM page_snapshot WHERE page_id = ?', [$page['id']]), (int) $db->fetchOne('SELECT COUNT(*) FROM content_snapshot WHERE content_id = ?', [$page['contents'][0]['contentId']])];

        for ($index = 0; $index < 3; ++$index) {
            $page = $client->request('GET', '/api/admin/pages/' . $page['id'])->toArray();
            $content = $client->request('GET', '/api/admin/contents/' . $page['contents'][0]['contentId'])->toArray();
            $body = $this->change($page);
            $body['contents'] = [['contentId' => $content['id'], 'version' => $content['version'], 'name' => $content['name'], 'blocks' => $content['blocks']]];
            self::assertSame(200, $client->request('PUT', '/api/admin/pages/' . $page['id'], ['headers' => ['Origin' => 'http://localhost'], 'json' => $body])->getStatusCode());
            self::assertSame(0, $client->request('GET', '/api/admin/pages?search=snapshot-stability&state=changes')->toArray()['total']);
            self::assertSame($counts, [(int) $db->fetchOne('SELECT COUNT(*) FROM page_snapshot WHERE page_id = ?', [$page['id']]), (int) $db->fetchOne('SELECT COUNT(*) FROM content_snapshot WHERE content_id = ?', [$content['id']])]);
        }
    }

    /** @param array<array-key,mixed> $options */
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new ContentV4Kernel('test', true);
    }

    private function assertDescendantFlag(Client $client, string $id, bool $expected): void
    {
        $kernel = self::$kernel;
        self::assertInstanceOf(ContentV4Kernel::class, $kernel);
        $counter = $kernel->queryCounter();
        $counter->beginCapture();
        self::assertSame($expected, $client->request('GET', '/api/admin/pages/' . $id)->toArray()['hasDescendants']);
        $descendantReads = array_values(array_filter($counter->endCapture(), static fn (array $statement): bool => str_contains($statement['sql'], 'page descendant')));
        self::assertCount(1, $descendantReads);
        self::assertStringContainsString('WHERE ancestor_page.id IN (?)', $descendantReads[0]['sql']);
        self::assertSame([$id, $id], array_values($descendantReads[0]['params']));
        $rows = $client->request('GET', '/api/admin/pages?pageSize=100')->toArray()['items'];
        $row = array_find($rows, static fn (array $row): bool => $row['id'] === $id);
        self::assertNotNull($row);
        self::assertSame($expected, $row['hasDescendants']);
    }

    private function move(Client $client, string $entry, ?string $parent): \Symfony\Contracts\HttpClient\ResponseInterface
    {
        $structure = $client->request('GET', '/api/admin/structure')->toArray();

        return $client->request('POST', '/api/admin/structure/' . $entry . '/move', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['revision' => $structure['revision'], 'routesRevision' => $structure['routesRevision'], 'parentId' => $parent, 'confirmPaths' => true]]);
    }
    private function editor(?PermissionCatalog $catalog = null): Client
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();
        self::getContainer()->get(DevelopmentPages::class)->load();

        if ($catalog instanceof PermissionCatalog) {
            self::getContainer()->set(PermissionCatalog::class, $catalog);
        }
        self::signInAs($client, self::staff(uniqid('n5-', true) . '@example.invalid'));

        return $client;
    }

    /** @return array<string,mixed> */
    private function create(Client $client, string $slug, string $type = 'page', ?string $parent = null, ?string $content = null): array
    {
        $body = ['type' => $type, 'entry' => ['root' => 'nav:main', 'parentId' => $parent], 'translations' => array_map(static fn (string $locale): array => ['locale' => $locale, 'title' => ucfirst($slug), 'slug' => $slug, 'slugAutomatic' => false], ['en', 'de']), 'contents' => 'listing' === $type ? [] : (null !== $content ? [['contentId' => $content]] : [['new' => ['name' => 'PRIVATE-N5-CONTENT', 'type' => 'section', 'blocks' => [['id' => Uuid::v7()->toRfc4122(), 'type' => 'text', 'version' => 1, 'shared' => [], 'translations' => ['en' => ['body' => 'Public English'], 'de' => ['body' => 'stored-needle']], 'omittedIn' => []]]]]]), ...('post' === $type ? ['publishedAt' => '2026-01-01T00:00:00Z'] : []), ...('listing' === $type ? ['listingType' => 'blog'] : [])];
        $response = $client->request('POST', '/api/admin/pages', ['headers' => ['Origin' => 'http://localhost'], 'json' => $body]);
        self::assertSame(201, $response->getStatusCode(), $response->getContent(false));

        return $response->toArray();
    }
    private function publish(Client $client, string $id, string $locale): void
    {
        $check = $client->request('GET', '/api/admin/pages/' . $id . '/publication-check?locale=' . $locale)->toArray();
        $states = $client->request('GET', '/api/admin/pages/' . $id . '/languages')->toArray()['languages'];
        $state = array_find($states, static fn (array $row): bool => $row['locale'] === $locale);
        $response = $client->request('POST', '/api/admin/pages/' . $id . '/languages/' . $locale . '/state', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['to' => 'published', 'revision' => $state['version'], 'checkRevision' => $check['checkRevisions'][$locale]]]);
        self::assertSame(200, $response->getStatusCode(), $response->getContent(false));
    }

    /** @param array<string,mixed> $page
     * @return array<string,mixed> */
    private function change(array $page): array
    {
        return ['version' => $page['version'], 'translations' => array_map(static function (array $row): array {
            unset($row['path'], $row['parentPath'], $row['formerPaths']);

            return $row;
        }, $page['translations']), 'contents' => array_map(static fn (array $row): array => ['contentId' => $row['contentId']], $page['contents'])];
    }
    private function action(Client $client, string $id, string $action, int $version, bool $confirm = false, ?string $selectedRevision = null): \Symfony\Contracts\HttpClient\ResponseInterface
    {
        return $client->request('delete' === $action ? 'DELETE' : 'POST', '/api/admin/pages/' . $id . ('delete' === $action ? '' : '/' . $action), ['headers' => ['Origin' => 'http://localhost'], 'json' => ['publicationRevision' => $selectedRevision ?? $client->request('GET', '/api/admin/pages/' . $id)->toArray()['publicationRevision'], 'version' => $version, 'confirmPaths' => $confirm]]);
    }
}
