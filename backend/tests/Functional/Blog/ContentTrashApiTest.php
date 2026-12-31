<?php

declare(strict_types=1);

namespace App\Tests\Functional\Blog;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Blog\Application\BlogRepository;
use App\Core\Blog\Application\ChangeLanguageState;
use App\Core\Blog\Application\LanguageStateStore;
use App\Core\Blog\Application\PublicLanguages;
use App\Core\Blog\Application\ReadBlog;
use App\Core\Blog\Domain\LanguageState;
use App\Core\Blog\Domain\LanguageStatus;
use App\Core\Blog\Domain\Term;
use App\Core\Blog\Infrastructure\Persistence\DefaultCategorySeeder;
use App\Core\Identity\Domain\Profile;
use App\Core\Shared\Application\Clock;
use App\Core\Site\Application\PageStore;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\BlogPermissions;
use App\Tests\Support\ManagedPageFixtures;
use App\Tests\Support\MutableClock;
use App\Tests\Support\PublicationMedia;
use App\Tests\Support\StaffAccounts;
use PHPUnit\Framework\Attributes\DataProvider;
use Symfony\Bundle\FrameworkBundle\KernelBrowser;
use Symfony\Contracts\HttpClient\ResponseInterface;

final class ContentTrashApiTest extends ApiTestCase
{
    use StaffAccounts;
    use ManagedPageFixtures;
    use PublicationMedia;

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    protected function tearDown(): void
    {
        $this->cleanPublicationMedia();
        parent::tearDown();
    }

    /** @return iterable<string, array{string, bool}> */
    public static function models(): iterable
    {
        foreach (['page', 'post'] as $kind) {
            yield $kind . '-legacy' => [$kind, false];

            yield $kind . '-managed' => [$kind, true];
        }
    }

    #[DataProvider('models')]
    public function testTrashRetainsStorageWithdrawsEveryPublicChannelAndRestoresOnlyDrafts(string $kind, bool $managed): void
    {
        $client = $this->editor();
        $body = $this->body($kind);
        $body['status'] = 'published';
        $body['publishedAt'] = '2030-01-01T00:00:00Z';
        $body['visibleFrom'] = '2029-01-01T00:00:00Z';
        $body['visibleUntil'] = '2032-01-01T00:00:00Z';
        $body['categoryIds'] = [Term::DEFAULT_ID];
        $topic = $body['translations'][0]['slug'] . '-topic';
        $tag = $this->send($client, 'POST', '/api/admin/blog/tags', ['translations' => [['locale' => 'en', 'name' => $topic, 'slug' => $topic]]])->toArray();
        $body['tagIds'] = [$tag['id']];
        $baseline = array_column($this->anonymous()->request('GET', '/api/blog/categories')->toArray()['items'], 'count', 'id');
        $post = $this->send($client, 'POST', '/api/admin/blog/posts', $body)->toArray();
        $id = $post['id'];
        $placement = $this->fixtureContentPage($id, showInMenu: true);
        $slug = $body['translations'][0]['slug'];

        if ($managed) {
            self::assertSame(200, $this->send($client, 'POST', '/api/admin/content/' . $id . '/languages/en/state', ['to' => 'published'])->getStatusCode());
        }
        $url = '/api/admin/blog/posts/' . $id;
        $post = $client->request('GET', $url)->toArray();
        $public = '/api/pages/en/blog/' . $slug;
        $live = $this->anonymous()->request('GET', $public);
        self::assertSame(200, $live->getStatusCode(), $live->getContent(false));
        self::assertCount(2, $live->toArray()['alternates']);
        $channels = ['/api/blog/sitemap', '/api/blog/sitemap.xml', '/api/navigation', '/api/pages/en/blog'];

        if ('post' === $kind) {
            $channels = [...$channels, '/api/blog/posts', '/api/blog/feed/en', '/api/blog/feed/en?category=blog'];
            self::assertSame(200, $this->anonymous()->request('GET', '/api/blog/posts/en/' . $slug)->getStatusCode());
        }
        $etags = [];

        foreach ($channels as $channel) {
            $response = $this->anonymous()->request('GET', $channel);
            self::assertSame(200, $response->getStatusCode(), $channel);
            self::assertStringContainsString($slug, $response->getContent(), $channel);
            $etags[$channel] = $response->getHeaders()['etag'][0];
        }
        $cached = self::getContainer()->get(BlogRepository::class)->post($id);
        self::assertNotNull($cached);
        $before = $this->retained($id);
        $postRow = self::db()->fetchAssociative('SELECT * FROM blog_post WHERE id = ?', [$id]);
        self::assertIsArray($postRow);
        $trash = $this->send($client, 'POST', $url . '/trash', ['version' => $post['version']]);
        self::assertSame(200, $trash->getStatusCode(), $trash->getContent(false));
        self::assertTrue($trash->toArray()['trashed']);
        self::assertSame([], self::getContainer()->get(PublicLanguages::class)->of($cached));
        self::assertNull(self::getContainer()->get(PublicLanguages::class)->view($cached, 'en'));
        self::assertSame($post['version'] + 1, $trash->toArray()['version']);
        self::assertStringContainsString('no-store', $trash->getHeaders()['cache-control'][0]);
        self::assertSame($before, $this->retained($id));
        $after = self::db()->fetchAssociative('SELECT * FROM blog_post WHERE id = ?', [$id]);
        self::assertIsArray($after);
        self::assertSame(array_diff_key($postRow, array_flip(['trashed', 'version', 'updated_at'])), array_diff_key($after, array_flip(['trashed', 'version', 'updated_at'])));
        self::assertSame(410, $this->anonymous()->request('GET', $public, ['headers' => ['If-None-Match' => $live->getHeaders()['etag'][0]]])->getStatusCode());
        self::assertSame('post' === $kind ? 410 : 404, $this->anonymous()->request('GET', '/api/blog/posts/en/' . $slug)->getStatusCode());

        $this->assertWithdrawn($etags, $slug);
        self::assertSame([], self::getContainer()->get(ReadBlog::class)->page('en', search: $slug)['items']);
        self::assertNotContains($tag['id'], array_column($this->anonymous()->request('GET', '/api/blog/tags')->toArray()['items'], 'id'));
        $categories = array_column($this->anonymous()->request('GET', '/api/blog/categories')->toArray()['items'], 'count', 'id');
        self::assertSame($baseline[Term::DEFAULT_ID], $categories[Term::DEFAULT_ID]);
        self::assertNotContains($id, array_column($client->request('GET', '/api/admin/content')->toArray()['items'], 'id'));
        self::assertNotContains($id, array_column($client->request('GET', '/api/admin/blog/posts')->toArray()['items'], 'id'));
        $structure = $client->request('GET', '/api/admin/pages')->toArray();
        self::assertTrue(array_column($structure['pages'], 'contentTrashed', 'id')[$placement]);
        $attached = self::getContainer()->get(PageStore::class)->get($placement);
        self::assertNotNull($attached);
        $owner = $attached->ownerId;
        self::assertTrue(array_column($client->request('GET', '/api/admin/navigation')->toArray()['items'], 'contentTrashed', 'id')[$owner]);
        $snapshot = $this->storage();
        $nested = ['revision' => $structure['revision'], 'routesRevision' => $structure['routesRevision'], 'kind' => 'page', 'labels' => $attached->labels, 'visible' => true, 'newTab' => false, 'page' => ['id' => $attached->id, 'version' => $attached->version, 'slugs' => $attached->slugs], 'content' => [...$body, 'version' => $trash->toArray()['version']]];
        self::assertSame(409, $this->send($client, 'PUT', '/api/admin/pages/' . $owner, $nested)->getStatusCode());
        self::assertSame($snapshot, $this->storage());

        foreach ([['PUT', $url, [...$body, 'version' => $trash->toArray()['version']]], ['PUT', $url, [...$body, 'version' => $post['version']]], ['POST', $url . '/publish', []], ['POST', $url . '/withdraw', []], ['POST', '/api/admin/content/' . $id . '/languages/en/state', ['to' => 'published']]] as [$method, $target, $input]) {
            self::assertSame(409, $this->send($client, $method, $target, $input)->getStatusCode(), $target);
            self::assertSame($snapshot, $this->storage());
        }
        $permissions = self::getContainer()->get(BlogPermissions::class);
        $permissions->publish = false;
        $permissions->manage = false;
        $restored = $this->send($client, 'POST', $url . '/restore', ['version' => $trash->toArray()['version']]);
        self::assertSame(200, $restored->getStatusCode(), $restored->getContent(false));
        $restored = $restored->toArray();
        self::assertFalse($restored['trashed']);
        self::assertSame('draft', $restored['status']);
        self::assertNull($restored['publishedAt']);
        self::assertNull($restored['visibleFrom']);
        self::assertNull($restored['visibleUntil']);
        self::assertSame($post['translations'], $restored['translations']);
        self::assertSame($post['blocks'], $restored['blocks']);
        $retained = $this->retained($id);
        $snapshots = array_column($before['content_snapshot'], null, 'id');
        self::assertSame($snapshots, array_intersect_key(array_column($retained['content_snapshot'], null, 'id'), $snapshots));
        unset($before['content_language_state'], $retained['content_language_state'], $before['content_snapshot'], $retained['content_snapshot']);
        self::assertSame($before, $retained);
        self::assertEqualsCanonicalizing(['en', 'de'], array_keys(self::getContainer()->get(LanguageStateStore::class)->states($id)));

        foreach (self::getContainer()->get(LanguageStateStore::class)->states($id) as $state) {
            self::assertSame(LanguageStatus::Draft, $state->status);
            self::assertNull($state->publishedSnapshotId);
            self::assertNull($state->publishAt);
            self::assertNull($state->releasePlan);
        }
        self::assertSame(404, $this->anonymous()->request('GET', $public)->getStatusCode());
        $this->assertWithdrawn($etags, $slug);
        self::assertSame(409, $this->send($client, 'PUT', $url, [...$body, 'version' => $post['version']])->getStatusCode());
    }

    public function testPlacementCleanupRejectsAnEditAfterPreflightEvenWithFreshRouteRevisions(): void
    {
        $client = $this->editor();
        $body = $this->body('post');
        $id = $this->send($client, 'POST', '/api/admin/blog/posts', $body)->toArray()['id'];
        $page = $this->fixtureContentPage($id, showInMenu: true);
        $url = '/api/admin/blog/posts/' . $id;
        $version = $client->request('GET', $url)->toArray()['version'];
        $body['version'] = $version;
        $body['translations'][0]['title'] = 'Independent edit';
        self::assertSame(200, $this->send($client, 'PUT', $url, $body)->getStatusCode());

        $state = $client->request('GET', '/api/admin/pages')->toArray();
        $owner = array_column($state['pages'], 'ownerId', 'id')[$page];
        $delete = '/api/admin/content/' . $id . '/placements/' . $owner . '?confirm=true&confirmPaths=true&confirmMembershipRemoval=true&revision=' . $state['revision'] . '&routesRevision=';
        self::assertSame(409, $this->send($client, 'DELETE', $delete . $version . ':' . $state['routesRevision'])->getStatusCode());
        $after = $client->request('GET', '/api/admin/pages')->toArray();
        self::assertSame($state['items'], $after['items']);
        self::assertSame($state['pages'], $after['pages']);
        self::assertContains($page, array_merge(...array_column($after['pages'], 'members')));
        self::assertSame(204, $this->send($client, 'DELETE', $delete . ($version + 1) . ':' . $state['routesRevision'])->getStatusCode());
    }

    public function testPlacementGuardReadsTheStoredVersionEvenWithACachedPost(): void
    {
        $client = $this->editor();
        $id = $this->send($client, 'POST', '/api/admin/blog/posts', $this->body('post'))->toArray()['id'];
        $cached = self::getContainer()->get(BlogRepository::class)->post($id);
        self::assertNotNull($cached);
        // Taxonomy reassignment writes the version directly, outside the page catalog.
        self::getContainer()->get(\Doctrine\DBAL\Connection::class)->update('blog_post', ['version' => $cached->version + 1], ['id' => $id]);
        $write = self::getContainer()->get(\App\Core\Blog\Application\WriteBlog::class);
        $this->expectException(\App\Core\Shared\Application\Rejected::class);
        self::getContainer()->get(\App\Core\Shared\Application\Transaction::class)->runWriting(static fn () => $write->assertPlacementVersion($id, $cached->version));
    }

    public function testConditionalCleanupKeepsIndependentPlacementsAndRejectsStaleVersions(): void
    {
        $client = $this->editor();
        $post = $this->send($client, 'POST', '/api/admin/blog/posts', $this->body('post'))->toArray();
        $url = '/api/admin/blog/posts/' . $post['id'];
        $this->fixtureContentPage($post['id']);
        self::assertSame(409, $this->send($client, 'POST', $url . '/trash', ['version' => 1, 'requireUnplaced' => true])->getStatusCode());
        self::assertFalse($client->request('GET', $url)->toArray()['trashed']);
        self::assertSame(200, $this->send($client, 'POST', $url . '/trash', ['version' => 1])->getStatusCode());
        self::assertSame(409, $this->send($client, 'DELETE', $url . '?unplacedVersion=2')->getStatusCode());
        self::assertSame($post['id'], $client->request('GET', $url)->toArray()['id']);

        $post = $this->send($client, 'POST', '/api/admin/blog/posts', $this->body('post'))->toArray();
        $url = '/api/admin/blog/posts/' . $post['id'];
        self::assertSame(422, $this->send($client, 'POST', $url . '/trash', ['version' => 1, 'requireUnplaced' => false])->getStatusCode());
        self::assertSame(200, $this->send($client, 'POST', $url . '/trash', ['version' => 1, 'requireUnplaced' => true])->getStatusCode());
        self::assertSame(422, $this->send($client, 'DELETE', $url . '?unplacedVersion=0')->getStatusCode());
        self::assertSame(409, $this->send($client, 'DELETE', $url . '?unplacedVersion=1')->getStatusCode());
        self::assertSame(204, $this->send($client, 'DELETE', $url . '?unplacedVersion=2')->getStatusCode());
    }

    public function testPostRenameHistoryTracksPublishedSnapshotsAndNeverLeaksDraftSlugs(): void
    {
        $client = $this->editor();
        $body = $this->body('post');
        $body['status'] = 'published';
        $body['publishedAt'] = '2030-01-01T00:00:00Z';
        $created = $this->send($client, 'POST', '/api/admin/blog/posts', $body)->toArray();
        $id = $created['id'];
        $original = $body['translations'][0]['slug'];
        $url = '/api/admin/blog/posts/' . $id;

        foreach (['second', 'final'] as $suffix) {
            $current = $client->request('GET', $url)->toArray();
            $body['version'] = $current['version'];

            foreach ($body['translations'] as &$translation) {
                $translation['slug'] = $original . '-' . $suffix;
            }
            unset($translation);
            self::assertSame(200, $this->send($client, 'PUT', $url, $body)->getStatusCode());
        }
        $canonical = '/api/blog/posts/en/' . $original . '-final';

        foreach ([$original, $original . '-second'] as $slug) {
            $response = $this->anonymous()->request('GET', '/api/blog/posts/en/' . $slug);
            self::assertSame(301, $response->getStatusCode());
            self::assertSame($canonical, $response->getHeaders(false)['location'][0]);
        }
        self::assertSame(200, $this->send($client, 'POST', '/api/admin/content/' . $id . '/languages/en/state', ['to' => 'published'])->getStatusCode());
        $current = $client->request('GET', $url)->toArray();
        $body['version'] = $current['version'];
        $draftSlug = $original . '-unpublished-canary';
        $body['translations'][0]['slug'] = $draftSlug;
        self::assertSame(200, $this->send($client, 'PUT', $url, $body)->getStatusCode());
        self::assertSame(404, $this->anonymous()->request('GET', '/api/blog/posts/en/' . $draftSlug)->getStatusCode());
        $redirect = $this->anonymous()->request('GET', '/api/blog/posts/en/' . $original);
        self::assertSame($canonical, $redirect->getHeaders(false)['location'][0]);
        self::assertSame(200, $this->send($client, 'POST', '/api/admin/content/' . $id . '/languages/en/state', ['to' => 'published'])->getStatusCode());
        $redirect = $this->anonymous()->request('GET', '/api/blog/posts/en/' . $original);
        self::assertSame('/api/blog/posts/en/' . $draftSlug, $redirect->getHeaders(false)['location'][0]);
        $current = $client->request('GET', $url)->toArray();
        self::assertSame(200, $this->send($client, 'POST', $url . '/trash', ['version' => $current['version']])->getStatusCode());
        self::assertSame(410, $this->anonymous()->request('GET', '/api/blog/posts/en/' . $original)->getStatusCode());
        self::assertSame(204, $this->send($client, 'DELETE', $url)->getStatusCode());
        self::assertSame(410, $this->anonymous()->request('HEAD', '/api/blog/posts/en/' . $draftSlug)->getStatusCode());
    }

    public function testDenialsAndMalformedActionsNeverChangeStorageAndPurgePreservesUnrelatedContentAndMedia(): void
    {
        $client = $this->editor();
        $body = $this->body('page');
        $image = $this->readyImage();
        $body['teaserMediaId'] = $image->id;
        $imageRow = self::db()->fetchAssociative('SELECT * FROM media_asset WHERE id = ?', [$image->id]);
        $post = $this->send($client, 'POST', '/api/admin/blog/posts', $body)->toArray();
        $placement = $this->fixtureContentPage($post['id']);
        $other = $this->send($client, 'POST', '/api/admin/blog/posts', $this->body('post'))->toArray();
        $otherRows = self::db()->fetchAssociative('SELECT * FROM blog_post WHERE id = ?', [$other['id']]);
        $url = '/api/admin/blog/posts/' . $post['id'];
        $contact = $this->anonymous();
        self::signInAs($contact, self::staff(uniqid('trash-contact-') . '@example.invalid', profiles: [Profile::Contact]));
        $snapshot = $this->storage();
        $permissions = self::getContainer()->get(BlogPermissions::class);

        foreach ([['POST', '/trash'], ['POST', '/restore'], ['DELETE', '']] as [$method, $suffix]) {
            self::assertSame(401, $this->send($this->anonymous(), $method, $url . $suffix, ['version' => 1])->getStatusCode());
            self::assertSame(403, $this->send($contact, $method, $url . $suffix, ['version' => 1])->getStatusCode());
            $permissions->blogDelete = false;
            self::assertSame(403, $this->send($client, $method, $url . $suffix, ['version' => 1])->getStatusCode());
            $permissions->blogDelete = true;
            self::assertSame(403, $client->request($method, $url . $suffix, ['headers' => ['Origin' => 'https://foreign.invalid'], 'json' => ['version' => 1]])->getStatusCode());
            self::assertSame($snapshot, $this->storage());
        }
        $activeDelete = $this->send($client, 'DELETE', $url);
        self::assertSame(409, $activeDelete->getStatusCode(), $activeDelete->getContent(false));
        self::assertSame(409, $this->send($client, 'POST', $url . '/restore', ['version' => 1])->getStatusCode());

        foreach ([[], ['version' => 0], ['version' => '1'], ['version' => 1, 'trashed' => true]] as $invalid) {
            self::assertSame(422, $this->send($client, 'POST', $url . '/trash', $invalid)->getStatusCode());
        }
        self::assertSame(409, $this->send($client, 'POST', $url . '/trash', ['version' => 99])->getStatusCode());
        self::assertSame(400, $client->request('POST', $url . '/trash', ['headers' => ['Content-Type' => 'application/json'], 'body' => '{'])->getStatusCode());
        self::assertSame(413, $client->request('POST', $url . '/trash', ['headers' => ['Content-Type' => 'application/json'], 'body' => str_repeat(' ', 1025)])->getStatusCode());
        self::assertSame($snapshot, $this->storage());
        $permissions->blogRead = false;
        $trashed = $this->send($client, 'POST', $url . '/trash', ['version' => 1]);
        self::assertSame(200, $trashed->getStatusCode());
        self::assertSame([], $trashed->toArray()['translations']);
        self::assertSame([], $trashed->toArray()['blocks']);
        self::assertSame(204, $this->send($client, 'DELETE', $url)->getStatusCode());
        self::assertFalse(self::db()->fetchOne('SELECT id FROM blog_post WHERE id = ?', [$post['id']]));

        foreach (['blog_post_translation' => 'post_id', 'content_block' => 'content_id', 'content_language_state' => 'content_id', 'content_snapshot' => 'content_id'] as $table => $column) {
            self::assertSame([], self::db()->fetchAllAssociative('SELECT * FROM ' . $table . ' WHERE ' . $column . ' = ?', [$post['id']]));
        }
        self::assertSame($otherRows, self::db()->fetchAssociative('SELECT * FROM blog_post WHERE id = ?', [$other['id']]));
        $detached = self::getContainer()->get(PageStore::class)->get($placement);
        self::assertNotNull($detached);
        self::assertNull($detached->contentId);
        self::assertSame($imageRow, self::db()->fetchAssociative('SELECT * FROM media_asset WHERE id = ?', [$image->id]));

        foreach (array_column($post['blocks'], 'id') as $blockId) {
            self::assertSame([], self::db()->fetchAllAssociative('SELECT * FROM content_block_text WHERE block_id = ?', [$blockId]));
        }
    }

    public function testScheduledMediaAndOverlayShapedDraftsStayInertAndKeepTheirSnapshots(): void
    {
        $client = $this->editor();
        $clock = self::getContainer()->get(Clock::class);
        self::assertInstanceOf(MutableClock::class, $clock);
        $image = $this->readyImage();
        $post = $this->send($client, 'POST', '/api/admin/blog/posts', [...$this->body('post'), 'teaserMediaId' => $image->id])->toArray();
        $url = '/api/admin/blog/posts/' . $post['id'];
        self::assertSame(200, $this->send($client, 'POST', '/api/admin/content/' . $post['id'] . '/languages/en/state', ['to' => 'scheduled', 'publishAt' => $clock->now()->modify('+1 hour')->format(DATE_ATOM), 'releaseMedia' => [['id' => $image->id, 'version' => 1]]])->getStatusCode());
        self::assertSame(200, $this->send($client, 'POST', '/api/admin/content/' . $post['id'] . '/languages/de/state', ['to' => 'not_planned'])->getStatusCode());
        self::db()->executeStatement('UPDATE content_snapshot SET created_at = ? WHERE content_id = ?', ['2020-01-01 00:00:00', $post['id']]);
        $version = $client->request('GET', $url)->toArray()['version'];
        $before = $this->retained($post['id']);
        $this->send($client, 'POST', $url . '/trash', ['version' => $version]);
        $clock->advance(7200);
        $store = self::getContainer()->get(LanguageStateStore::class);
        $store->purgeDiscarded($clock->now());
        self::assertSame(0, $store->prune($post['id'], 'en', 0, []));
        self::assertSame(0, self::getContainer()->get(ChangeLanguageState::class)->promoteDue());
        self::assertSame($before, $this->retained($post['id']));
        self::assertNull(self::db()->fetchOne('SELECT released_profile FROM media_asset WHERE id = ?', [$image->id]));
        self::assertSame(200, $this->send($client, 'POST', $url . '/restore', ['version' => $version + 1])->getStatusCode());
        self::assertSame(LanguageStatus::NotPlanned, $store->states($post['id'])['de']->status);
        self::assertSame(LanguageStatus::Draft, $store->states($post['id'])['en']->status);
        self::assertSame(0, self::getContainer()->get(ChangeLanguageState::class)->promoteDue());
        self::assertNull(self::db()->fetchOne('SELECT released_profile FROM media_asset WHERE id = ?', [$image->id]));

        $overlay = $this->send($client, 'POST', '/api/admin/blog/posts', $this->body('page'))->toArray();
        $store = self::getContainer()->get(LanguageStateStore::class);

        foreach (['en', 'de'] as $locale) {
            $store->save(new LanguageState($overlay['id'], $locale, LanguageStatus::Draft));
        }
        $url = '/api/admin/blog/posts/' . $overlay['id'];
        self::assertSame([], self::db()->fetchAllAssociative('SELECT id FROM content_snapshot WHERE content_id = ?', [$overlay['id']]));
        self::assertSame(200, $this->send($client, 'POST', $url . '/trash', ['version' => 1])->getStatusCode());
        self::assertSame(200, $this->send($client, 'POST', $url . '/restore', ['version' => 2])->getStatusCode());
        self::assertNotNull($store->states($overlay['id'])['en']->draftSnapshotId);
        self::assertSame(200, $this->send($client, 'POST', $url . '/trash', ['version' => 3])->getStatusCode());
        self::assertSame(204, $this->send($client, 'DELETE', $url)->getStatusCode());
    }

    public function testTrashCountsUseTheSameFiltersAndPaginationAsRows(): void
    {
        $client = $this->editor();
        $ids = [];

        foreach (['page', 'post', 'post'] as $kind) {
            $body = $this->body($kind);
            $body['translations'][0]['title'] = 'trash-list-canary';
            $post = $this->send($client, 'POST', '/api/admin/blog/posts', $body)->toArray();
            $ids[] = $post['id'];
            self::assertSame(200, $this->send($client, 'POST', '/api/admin/blog/posts/' . $post['id'] . '/trash', ['version' => 1])->getStatusCode());
        }
        $base = '/api/admin/content?search=trash-list-canary&kind=post&language=en';
        $default = $client->request('GET', $base)->toArray();
        self::assertSame([0, 2, false], [$default['total'], $default['trashTotal'], $default['trashTruncated']]);
        $trash = $client->request('GET', $base . '&status=trash&pageSize=1&page=2')->toArray();
        self::assertSame([2, 2, 2, false], [$trash['total'], $trash['trashTotal'], $trash['pages'], $trash['truncated']]);
        self::assertCount(1, $trash['items']);
        self::assertTrue($trash['items'][0]['trashed']);
        self::assertContains($trash['items'][0]['id'], $ids);
        self::assertSame(0, $client->request('GET', str_replace('language=en', 'language=fr', $base) . '&status=trash')->toArray()['trashTotal']);
    }

    public function testSelectedRowRequestsKeepNonSelectedAndConflictingRowsUntouched(): void
    {
        $client = $this->editor();
        $posts = [];

        foreach (range(1, 4) as $index) {
            $posts[] = $this->send($client, 'POST', '/api/admin/blog/posts', $this->body(0 === $index % 2 ? 'page' : 'post'))->toArray();
        }
        [$first, $sentinel, $third, $conflict] = $posts;
        $base = '/api/admin/blog/posts/';
        self::assertSame(200, $this->send($client, 'POST', $base . $conflict['id'] . '/trash', ['version' => 1])->getStatusCode());
        self::assertSame(200, $this->send($client, 'POST', $base . $conflict['id'] . '/restore', ['version' => 2])->getStatusCode());
        $unchanged = [];

        foreach ([$sentinel, $conflict] as $post) {
            $unchanged[$post['id']] = $client->request('GET', $base . $post['id'])->toArray();
        }

        // The same guarded row endpoints are used by bulk actions; no server-side bulk shortcut.
        foreach ([$first, $third, $conflict] as $post) {
            $response = $this->send($client, 'POST', $base . $post['id'] . '/trash', ['version' => 1]);
            self::assertSame($post['id'] === $conflict['id'] ? 409 : 200, $response->getStatusCode());
        }

        foreach ([$first, $third] as $post) {
            $stored = $client->request('GET', $base . $post['id'])->toArray();
            self::assertTrue($stored['trashed']);
            self::assertSame(2, $stored['version']);
        }

        foreach ($unchanged as $id => $before) {
            self::assertSame($before, $client->request('GET', $base . $id)->toArray());
        }
    }

    /** @param array<string, string> $etags */
    private function assertWithdrawn(array $etags, string $slug): void
    {
        foreach ($etags as $channel => $etag) {
            $response = $this->anonymous()->request('GET', $channel, ['headers' => ['If-None-Match' => $etag]]);
            self::assertSame(200, $response->getStatusCode(), $channel);
            self::assertStringNotContainsString($slug, $response->getContent(), $channel);
        }
    }

    private function editor(): Client
    {
        $client = $this->anonymous();
        self::getContainer()->set(Clock::class, new MutableClock());
        self::getContainer()->get(SettingsSeeder::class)->seed();
        self::getContainer()->get(DefaultCategorySeeder::class)->seed();
        self::signInAs($client, self::staff(uniqid('trash-') . '@example.invalid'));
        $this->fixtureListing();

        return $client;
    }

    private function anonymous(): Client
    {
        self::getContainer();
        // Independent cookie jars share the injected clock and permissions in the same kernel.
        $browser = new KernelBrowser(self::$kernel ?? throw new \LogicException('The test kernel must be booted.'));
        $browser->disableReboot();
        // Native session storage otherwise reuses the last PHP session id when loginUser has no cookie yet.
        session_id('');

        return new Client($browser, ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json', 'Origin' => 'http://localhost']]);
    }

    /** @return array<string, mixed> */
    private function body(string $kind): array
    {
        $slug = uniqid('trash-canary-');

        return ['kind' => $kind, 'status' => 'draft', 'translations' => array_map(static fn (string $locale): array => ['locale' => $locale, 'title' => $slug, 'slug' => $slug, 'excerpt' => $slug, 'bodyMarkdown' => 'Retained working copy'], ['en', 'de']), ...('page' === $kind ? ['blocks' => [['type' => 'text', 'translations' => ['en' => ['body' => 'Retained block'], 'de' => ['body' => 'Retained block']]]]] : [])];
    }

    /** @param array<string, mixed> $body */
    private function send(Client $client, string $method, string $url, array $body = []): ResponseInterface
    {
        return $client->request($method, $url, ['headers' => ['Content-Type' => 'application/json'], 'body' => [] === $body ? '{}' : json_encode($body, JSON_THROW_ON_ERROR)]);
    }

    /** @return array<string, list<array<string, mixed>>> */
    private function retained(string $id): array
    {
        $rows = [];

        foreach (['blog_post_translation' => 'post_id', 'blog_post_category' => 'post_id', 'blog_post_tag' => 'post_id', 'content_block' => 'content_id', 'content_language_state' => 'content_id', 'content_snapshot' => 'content_id'] as $table => $column) {
            $rows[$table] = self::db()->fetchAllAssociative('SELECT * FROM ' . $table . ' WHERE ' . $column . ' = ? ORDER BY 1', [$id]);
        }
        $rows['content_block_text'] = self::db()->fetchAllAssociative('SELECT t.* FROM content_block_text t JOIN content_block b ON b.block_id = t.block_id WHERE b.content_id = ? ORDER BY 1, 2', [$id]);

        foreach (['managed_page', 'navigation_entry', 'tree_node', 'blog_term', 'blog_term_translation'] as $table) {
            $rows[$table] = self::db()->fetchAllAssociative('SELECT * FROM ' . $table . ' ORDER BY 1');
        }

        return $rows;
    }

    /** @return array<string, list<array<string, mixed>>> */
    private function storage(): array
    {
        $rows = [];

        foreach (['blog_post', 'blog_post_translation', 'blog_post_category', 'blog_post_tag', 'content_block', 'content_block_text', 'content_language_state', 'content_snapshot', 'managed_page', 'managed_page_catalog', 'navigation_entry', 'tree_node', 'media_asset'] as $table) {
            $rows[$table] = self::db()->fetchAllAssociative('SELECT * FROM ' . $table . ' ORDER BY 1');
        }

        return $rows;
    }
}
