<?php

declare(strict_types=1);

namespace App\Tests\Functional\Blog;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Blog\Domain\Term;
use App\Core\Blog\Infrastructure\Persistence\DefaultCategorySeeder;
use App\Core\Identity\Domain\Profile;
use App\Tests\Support\ManagedPageFixtures;
use App\Tests\Support\StaffAccounts;
use Symfony\Contracts\HttpClient\ResponseInterface;

final class TaxonomyRootApiTest extends ApiTestCase
{
    use ManagedPageFixtures;
    use StaffAccounts;

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    public function testCatalogCreateRenameOrderAndStaleCasPreserveRealTrees(): void
    {
        $client = $this->editor();
        $catalog = $this->catalog($client);
        self::assertSame(['blog:categories'], array_column($catalog['items'], 'key'));
        $key = $this->root($client, 'Stories');
        self::assertSame([], $this->get($client, 'categories?root=' . rawurlencode($key))['items']);
        $term = $this->category($client, $key, 'story');
        $before = $this->snapshot();
        self::assertSame(409, $this->send($client, 'PUT', 'category-roots/' . rawurlencode($key), ['revision' => 0, 'labels' => ['en' => 'Stale']])->getStatusCode());
        self::assertSame($before, $this->snapshot());
        $catalog = $this->catalog($client);
        self::assertSame(200, $this->send($client, 'PUT', 'category-roots/' . rawurlencode($key), ['revision' => $catalog['revision'], 'labels' => ['en' => 'New label', 'de' => 'Neuer Name']])->getStatusCode());
        self::assertSame('story', $this->get($client, 'categories/' . $term)['paths']['en']);
        $catalog = $this->catalog($client);
        self::assertSame(200, $this->send($client, 'POST', 'category-roots/reorder', ['revision' => $catalog['revision'], 'keys' => [$key, Term::TREE]])->getStatusCode());
        self::assertSame([$key, Term::TREE], array_column($this->catalog($client)['items'], 'key'));
        $before = $this->snapshot();
        self::assertSame(409, $this->send($client, 'POST', 'category-roots/reorder', ['revision' => $catalog['revision'], 'keys' => [Term::TREE, $key]])->getStatusCode());
        self::assertSame($before, $this->snapshot());
    }

    public function testSecondRootIsInThePublicNamespaceCountsMembershipFiltersAndNavigationTargets(): void
    {
        $client = $this->editor();
        $key = $this->root($client, 'Second root');
        $parent = $this->category($client, $key, 'studio');
        $child = $this->category($client, $key, 'notes', $parent);
        $leaf = $this->category($client, $key, 'detail', $child);
        $post = $this->send($client, 'POST', 'posts', $this->post([$leaf], 'root-story'))->toArray();
        self::assertSame([$leaf], $post['categoryIds']);
        self::assertCount(3, $this->get($client, 'categories?root=' . rawurlencode($key))['items']);
        self::assertCount(4, $this->get($client, 'categories')['items']);
        $public = $this->client()->request('GET', '/api/blog/categories/en/studio/notes/detail');
        self::assertSame(200, $public->getStatusCode(), $public->getContent(false));
        self::assertSame([$parent, $child, $leaf], array_column($public->toArray()['breadcrumbs'], 'id'));
        self::assertStringNotContainsString('rootLabels', $public->getContent());
        $items = $this->client()->request('GET', '/api/blog/categories?locale=en')->toArray()['items'];
        self::assertSame(1, array_first(array_filter($items, static fn (array $row): bool => $row['id'] === $parent))['count']);
        self::assertSame(1, $this->client()->request('GET', '/api/blog/posts?locale=en&category=studio')->toArray()['total']);
        self::assertNotContains('/en/blog/category/studio/notes/detail', array_column($this->client()->request('GET', '/api/blog/sitemap')->toArray()['items'], 'path'));
        self::assertContains($leaf, array_column($client->request('GET', '/api/admin/navigation')->toArray()['categories'], 'id'));
        self::assertSame($key, $this->get($client, 'categories/' . $leaf)['rootKey']);
    }

    public function testRootDeletionRefusesLiveAndTrashedCategoriesAndKeepsAssignmentsUntilExplicitPurge(): void
    {
        $client = $this->editor();
        $key = $this->root($client, 'Used root');
        $parent = $this->category($client, $key, 'removed');
        $child = $this->category($client, $key, 'child', $parent);
        $post = $this->send($client, 'POST', 'posts', $this->post([$parent, $child, Term::DEFAULT_ID], 'retained-post'))->toArray();
        $preview = $this->get($client, 'category-roots/' . rawurlencode($key) . '/removal')['removal'];
        $before = $this->snapshot();
        $refused = $this->send($client, 'POST', 'category-roots/' . rawurlencode($key) . '/remove', $this->confirmation($preview));
        self::assertSame(409, $refused->getStatusCode());
        self::assertSame([2, 0], [$refused->toArray(false)['categoryCount'], $refused->toArray(false)['trashCount']]);
        self::assertSame($before, $this->snapshot());

        foreach ([$child, $parent] as $id) {
            $term = $this->get($client, 'categories/' . $id);
            self::assertSame(200, $this->send($client, 'POST', 'categories/' . $id . '/trash', ['confirm' => true, 'usageRevision' => $term['usageRevision']])->getStatusCode());
        }
        self::assertSame($post['categoryIds'], $this->get($client, 'posts/' . $post['id'])['categoryIds']);
        $preview = $this->get($client, 'category-roots/' . rawurlencode($key) . '/removal')['removal'];
        $refused = $this->send($client, 'POST', 'category-roots/' . rawurlencode($key) . '/remove', $this->confirmation($preview));
        self::assertSame(409, $refused->getStatusCode());
        self::assertSame([2, 2], [$refused->toArray(false)['categoryCount'], $refused->toArray(false)['trashCount']]);

        foreach ([$child, $parent] as $id) {
            $term = $this->get($client, 'categories/' . $id);
            $purged = $client->request('DELETE', '/api/admin/blog/categories/' . $id . '?confirm=true&usageRevision=' . $term['usageRevision'], ['headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'application/json']]);
            self::assertSame(204, $purged->getStatusCode(), $purged->getContent(false));
        }
        $preview = $this->get($client, 'category-roots/' . rawurlencode($key) . '/removal')['removal'];
        self::assertSame(200, $this->send($client, 'POST', 'category-roots/' . rawurlencode($key) . '/remove', $this->confirmation($preview))->getStatusCode());
        self::assertSame([Term::DEFAULT_ID], $this->get($client, 'posts/' . $post['id'])['categoryIds']);
        self::assertSame($post['translations'], $this->get($client, 'posts/' . $post['id'])['translations']);
    }

    public function testFirstChildAndUsageChangesInvalidateRemovalWithoutPartialWrites(): void
    {
        $client = $this->editor();
        $key = $this->root($client, 'Race root');
        $preview = $this->get($client, 'category-roots/' . rawurlencode($key) . '/removal')['removal'];
        $child = $this->category($client, $key, 'first-child');
        $before = $this->snapshot();
        self::assertSame(409, $this->send($client, 'POST', 'category-roots/' . rawurlencode($key) . '/remove', $this->confirmation($preview))->getStatusCode());
        self::assertSame($before, $this->snapshot());
        $preview = $this->get($client, 'category-roots/' . rawurlencode($key) . '/removal')['removal'];
        $this->send($client, 'POST', 'posts', $this->post([$child], 'new-membership'));
        $before = $this->snapshot();
        self::assertSame(409, $this->send($client, 'POST', 'category-roots/' . rawurlencode($key) . '/remove', $this->confirmation($preview))->getStatusCode());
        self::assertSame($before, $this->snapshot());
    }

    public function testClearingAnIntentionallyRemovedDefaultDoesNotRecreateItsIdentity(): void
    {
        $client = $this->editor();
        $detail = $this->get($client, 'categories/' . Term::DEFAULT_ID);
        self::assertSame(200, $this->send($client, 'POST', 'categories/' . Term::DEFAULT_ID . '/trash', ['confirm' => true, 'usageRevision' => $detail['usageRevision']])->getStatusCode());
        $detail = $this->get($client, 'categories/' . Term::DEFAULT_ID);
        $response = $client->request('DELETE', '/api/admin/blog/categories/' . Term::DEFAULT_ID . '?confirm=true&usageRevision=' . $detail['usageRevision'], ['headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'application/json']]);
        self::assertSame(204, $response->getStatusCode(), $response->getContent(false));
        $this->category($client, Term::TREE, 'temporary-default-root-category');
        $preview = $this->get($client, 'category-roots/' . rawurlencode(Term::TREE) . '/removal')['removal'];
        self::assertSame([], $preview['preservedIds']);
        self::assertSame(200, $this->send($client, 'POST', 'category-roots/' . rawurlencode(Term::TREE) . '/remove', $this->confirmation($preview))->getStatusCode());
        $seeder = self::getContainer()->get(DefaultCategorySeeder::class);
        $seeder->seed();
        $seeder->seed();
        self::assertSame([], $this->get($client, 'categories')['items']);
        self::assertSame(['blog:categories'], array_column($this->catalog($client)['items'], 'key'));
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM fixture_load WHERE id = ?', [Term::INITIALIZED]));
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM blog_term WHERE id = ?', [Term::DEFAULT_ID]));
    }

    public function testDefaultClearKeepsItsIdentityAncestorPathAndInitializationMarker(): void
    {
        $client = $this->editor();
        $ancestor = $this->category($client, Term::TREE, 'ancestor');
        self::assertSame(200, $this->send($client, 'PUT', 'categories/' . Term::DEFAULT_ID, [...$this->translation('blog'), 'parentId' => $ancestor])->getStatusCode());
        $extra = $this->category($client, Term::TREE, 'extra');
        $post = $this->send($client, 'POST', 'posts', $this->post([$extra], 'default-clear'))->toArray();
        $markers = self::db()->fetchAllAssociative('SELECT * FROM fixture_load ORDER BY id');
        $preview = $this->get($client, 'category-roots/' . rawurlencode(Term::TREE) . '/removal')['removal'];
        self::assertSame('clear', $preview['mode']);
        self::assertSame([Term::DEFAULT_ID, $ancestor], $preview['preservedIds']);
        self::assertSame([$extra], $preview['removedIds']);
        $positions = self::db()->fetchAllAssociative('SELECT * FROM tree_node ORDER BY id');
        self::assertSame(200, $this->send($client, 'POST', 'category-roots/' . rawurlencode(Term::TREE) . '/remove', $this->confirmation($preview))->getStatusCode());
        self::assertSame('ancestor/blog', $this->get($client, 'categories/' . Term::DEFAULT_ID)['paths']['en']);
        self::assertFalse($this->get($client, 'categories/' . Term::DEFAULT_ID)['trashed']);
        self::assertFalse($this->get($client, 'categories/' . $ancestor)['trashed']);
        self::assertTrue($this->get($client, 'categories/' . $extra)['trashed']);
        self::assertSame($positions, self::db()->fetchAllAssociative('SELECT * FROM tree_node ORDER BY id'));
        self::assertSame([$extra], $this->get($client, 'posts/' . $post['id'])['categoryIds']);
        self::assertSame($markers, self::db()->fetchAllAssociative('SELECT * FROM fixture_load ORDER BY id'));
        self::assertSame(['blog:categories'], array_column($this->catalog($client)['items'], 'key'));
    }

    public function testCurrentAndHistoricalPathsCannotBeClaimedByAnotherRoot(): void
    {
        $client = $this->editor();
        $first = $this->root($client, 'History source');
        $second = $this->root($client, 'History destination');
        $id = $this->category($client, $first, 'historic');
        self::assertSame(200, $this->send($client, 'PUT', 'categories/' . $id, $this->translation('current'))->getStatusCode());
        $before = $this->snapshot();
        self::assertSame(409, $this->send($client, 'POST', 'categories?root=' . rawurlencode($second), $this->translation('historic'))->getStatusCode());
        self::assertSame($before, $this->snapshot());
        $legacy = $this->client()->request('GET', '/api/blog/categories/en/historic');
        self::assertSame(200, $legacy->getStatusCode());
        self::assertSame('/en/blog/category/current', $legacy->toArray()['redirectPath']);
        self::assertSame($id, $legacy->toArray()['id']);
    }

    public function testForeignOwnersParentsAndForgedIdentityAreRejectedAndEditorialGetsNoNavigationData(): void
    {
        $client = $this->editor(Profile::Editorial);
        $key = $this->root($client, 'Editorial root');
        $before = $this->snapshot();
        self::assertSame(422, $this->send($client, 'POST', 'categories?root=' . rawurlencode($key), [...$this->translation('wrong-parent'), 'parentId' => Term::DEFAULT_ID])->getStatusCode());
        self::assertSame(404, $client->request('GET', '/api/admin/blog/categories?root=nav%3Amain')->getStatusCode());
        self::assertSame(422, $this->send($client, 'POST', 'category-roots', ['revision' => 1, 'labels' => ['en' => 'Forged'], 'consumer' => 'site.navigation', 'purpose' => 'navigation', 'key' => 'nav:main'])->getStatusCode());
        self::assertSame($before, $this->snapshot());
        self::assertStringNotContainsString('nav:main', json_encode($this->catalog($client), \JSON_THROW_ON_ERROR));
        self::assertNull($this->get($client, 'category-roots/' . rawurlencode($key) . '/removal')['removal']['navigationReferenceCount']);
        self::assertSame(403, $client->request('GET', '/api/admin/navigation')->getStatusCode());
        $guest = $this->client();
        self::assertSame(401, $guest->request('GET', '/api/admin/blog/category-roots')->getStatusCode());
        self::assertSame(403, $client->request('POST', '/api/admin/blog/category-roots', ['headers' => ['Origin' => 'https://foreign.invalid'], 'json' => ['revision' => 1, 'labels' => ['en' => 'Foreign']]])->getStatusCode());
    }

    /** @return array<string, mixed> */
    private function catalog(Client $client): array
    {
        $response = $client->request('GET', '/api/admin/blog/category-roots');
        self::assertSame(200, $response->getStatusCode(), $response->getContent(false));
        self::assertStringContainsString('no-store', $response->getHeaders()['cache-control'][0]);

        return $response->toArray();
    }

    private function root(Client $client, string $label): string
    {
        $before = $this->catalog($client);
        $response = $this->send($client, 'POST', 'category-roots', ['revision' => $before['revision'], 'labels' => ['en' => $label]]);
        self::assertSame(201, $response->getStatusCode(), $response->getContent(false));
        $keys = array_values(array_diff(array_column($response->toArray()['items'], 'key'), array_column($before['items'], 'key')));
        self::assertCount(1, $keys);

        return $keys[0];
    }

    private function category(Client $client, string $key, string $slug, ?string $parent = null): string
    {
        $response = $this->send($client, 'POST', 'categories?root=' . rawurlencode($key), [...$this->translation($slug), 'parentId' => $parent]);
        self::assertSame(201, $response->getStatusCode(), $response->getContent(false));

        return $response->toArray()['id'];
    }

    /** @return array<string, mixed> */
    private function translation(string $slug): array
    {
        return ['translations' => [['locale' => 'en', 'name' => $slug, 'slug' => $slug]]];
    }

    /** @param list<string> $ids
     * @return array<string, mixed> */
    private function post(array $ids, string $slug): array
    {
        return ['status' => 'published', 'publishedAt' => '2020-01-01T00:00:00Z', 'categoryIds' => $ids, 'translations' => [['locale' => 'en', 'title' => $slug, 'slug' => $slug, 'excerpt' => 'Root fixture', 'bodyMarkdown' => 'Published root fixture.']]];
    }

    /** @param array<string, mixed> $preview
     * @return array<string, mixed> */
    private function confirmation(array $preview): array
    {
        return ['revision' => $preview['revision'], 'treeRevision' => $preview['treeRevision'], 'usageRevision' => $preview['usageRevision'], 'confirm' => true, 'acknowledgeLinks' => true];
    }

    /** @return array<string, mixed> */
    private function get(Client $client, string $path): array
    {
        $response = $client->request('GET', '/api/admin/blog/' . $path);
        self::assertSame(200, $response->getStatusCode(), $response->getContent(false));

        return $response->toArray();
    }

    /** @param array<string, mixed> $body */
    private function send(Client $client, string $method, string $path, array $body): ResponseInterface
    {
        return $client->request($method, '/api/admin/blog/' . $path, ['headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'application/json'], 'body' => json_encode($body, \JSON_THROW_ON_ERROR)]);
    }

    private function editor(Profile $profile = Profile::Admin): Client
    {
        self::getContainer()->get(DefaultCategorySeeder::class)->seed();
        $this->fixtureListing();
        $client = $this->client();
        self::signInAs($client, self::staff(uniqid('roots-', true) . '@example.org', profiles: [$profile]));

        return $client;
    }

    private function client(): Client
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();

        return $client;
    }

    /** @return array<string, list<array<string, mixed>>> */
    private function snapshot(): array
    {
        $snapshot = [];

        foreach (['tree_root_catalog', 'tree_root', 'tree_key', 'tree_node', 'blog_term', 'blog_term_translation', 'blog_term_alias', 'blog_post', 'blog_post_translation', 'blog_post_category', 'navigation_entry', 'fixture_load'] as $table) {
            $snapshot[$table] = self::db()->fetchAllAssociative('SELECT * FROM ' . $table . ' ORDER BY 1');
        }

        return $snapshot;
    }
}
