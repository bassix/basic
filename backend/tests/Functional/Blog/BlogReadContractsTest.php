<?php

declare(strict_types=1);

namespace App\Tests\Functional\Blog;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Blog\Application\BlogRepository;
use App\Core\Blog\Application\PostQuery;
use App\Core\Blog\Application\ReadBlog;
use App\Core\Blog\Infrastructure\Persistence\DefaultCategorySeeder;
use App\Core\Identity\Domain\Profile;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Trees;
use App\Tests\Support\MutableClock;
use App\Tests\Support\StaffAccounts;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\KernelBrowser;
use Symfony\Contracts\HttpClient\ResponseInterface;

#[Group('critical')]
final class BlogReadContractsTest extends ApiTestCase
{
    use StaffAccounts;
    use \App\Tests\Support\ManagedPageFixtures;

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    public function testPublicationOrderPrecedesListingFeedAndAdminPagination(): void
    {
        $editor = $this->editor(new MutableClock());
        $category = $this->term($editor, 'categories', 'ordering');
        $tag = $this->term($editor, 'tags', 'ordering');
        $terms = ['categoryIds' => [$category['id']], 'tagIds' => [$tag['id']]];
        $ids = $members = [];

        for ($i = 0; $i < 21; ++$i) {
            $post = $this->write($editor, 'POST', 'posts', [...$this->post('order-' . $i), ...$terms, 'publishedAt' => $i < 18 ? '2020-01-01T00:00:00Z' : ['2021-01-01T00:00:00Z', '2021-01-01T01:00:00+01:00', '2020-12-31T19:00:00-05:00'][$i - 18]])->toArray();
            $ids[] = $post['id'];
            $members[$post['id']] = $this->fixtureContentPage($post['id']);
        }
        $old = array_slice($ids, 0, 18);
        $equal = array_slice($ids, 18);
        rsort($old, SORT_STRING);
        rsort($equal, SORT_STRING);
        $expected = [...$equal, ...$old];
        $ascending = $ids;
        sort($ascending, SORT_STRING);
        $db = self::getContainer()->get(\Doctrine\DBAL\Connection::class);

        foreach ($ascending as $i => $id) {
            $db->update('blog_post', ['updated_at' => sprintf('2030-01-01 00:00:%02d', 59 - $i)], ['id' => $id]);
        }
        self::getContainer()->get(\Doctrine\ORM\EntityManagerInterface::class)->clear();
        $draft = $this->write($editor, 'POST', 'posts', [...$this->post('order-draft'), ...$terms, 'status' => 'draft', 'publishedAt' => null])->toArray();
        $unavailable = $this->write($editor, 'POST', 'posts', [...$this->post('language-canary', 'de'), ...$terms, 'publishedAt' => '2022-01-01T00:00:00Z'])->toArray();
        // Both canaries are saved members, ahead of the visible posts; neither is public in English.
        $savedMembers = [$this->fixtureContentPage($draft['id']), $this->fixtureContentPage($unavailable['id']), ...array_map(static fn (string $id): string => $members[$id], $ascending)];
        $outside = $editor->request('POST', '/api/admin/blog/posts', ['headers' => ['Origin' => 'http://localhost'], 'json' => $this->post('outside-canary')]);
        self::assertSame(201, $outside->getStatusCode(), $outside->getContent(false));
        // Saved member order deliberately disagrees with publication and descending IDs.
        $listing = $this->fixtureListing();
        $store = self::getContainer()->get(\App\Core\Site\Application\PageStore::class);
        $store->run(fn () => self::getContainer()->get(Trees::class)->run('nav:main', static function () use ($store, $listing, $savedMembers): void {
            $store->fence();
            $store->save(new \App\Core\Site\Domain\ManagedPage($listing->id, $listing->ownerId, 'listing', $listing->labels, $listing->slugs, null, $savedMembers, published: true, version: $listing->version + 1));
        }));
        self::assertSame($savedMembers, $store->get($listing->id)?->members);
        self::assertSame(200, $this->get('/api/pages/de/blog/language-canary')->getStatusCode());
        self::assertSame(404, $this->get('/api/pages/en/blog/language-canary')->getStatusCode());
        self::assertSame(404, $this->get('/api/pages/en/blog/order-draft')->getStatusCode());

        foreach ([['/api/blog/posts?category=ordering', 10], ['/api/pages/en/blog', 20], ['/api/pages/en/blog/tag/ordering', 20]] as [$url, $size]) {
            foreach ([1, 2] as $page) {
                $result = $this->get(1 === $page ? $url : $url . (str_contains($url, '?') ? '&' : '?') . 'page=' . $page)->toArray();
                self::assertSame(array_slice($expected, ($page - 1) * $size, $size), array_column($result['items'], 'id'));
                self::assertSame(21, $result['total']);
                self::assertSame((int) ceil(21 / $size), $result['pages']);
                self::assertStringNotContainsString('order-draft', json_encode($result, \JSON_THROW_ON_ERROR));
                self::assertStringNotContainsString('language-canary', json_encode($result, \JSON_THROW_ON_ERROR));
                self::assertStringNotContainsString('outside-canary', json_encode($result, \JSON_THROW_ON_ERROR));
            }
        }
        $feed = $this->get('/api/blog/feed/en')->toArray();
        self::assertSame(array_map(static fn (string $id): string => 'urn:uuid:' . $members[$id], array_slice($expected, 0, 20)), array_column($feed['items'], 'id'));
        self::assertStringNotContainsString('order-draft', json_encode($feed, \JSON_THROW_ON_ERROR));
        self::assertStringNotContainsString('language-canary', json_encode($feed, \JSON_THROW_ON_ERROR));
        self::assertStringNotContainsString('outside-canary', json_encode($feed, \JSON_THROW_ON_ERROR));

        $url = '/api/admin/content?kind=post&search=order-&pageSize=100';
        self::assertSame([...$expected, $draft['id']], array_column($editor->request('GET', $url)->toArray()['items'], 'id'));
        self::assertSame(array_slice($expected, 2, 2), array_column($editor->request('GET', '/api/admin/content?kind=post&search=order-&pageSize=2&page=2')->toArray()['items'], 'id'));
        self::assertSame($ascending, array_column($editor->request('GET', $url . '&status=published&sort=changed')->toArray()['items'], 'id'));
        self::assertSame($equal[0], self::getContainer()->get(BlogRepository::class)->index('order-', 'published', 'en', new \DateTimeImmutable('2031-01-01'), 1, 'post', publicationDirection: 'desc')[0]->id, 'Publication ordering applies before the index cap.');
        // Equal publication instants always retain the descending-ID tie-break.
        $ascendingPublication = [...$old, ...$equal];
        self::assertSame([...$ascendingPublication, $draft['id']], array_column($editor->request('GET', $url . '&sort=publication&direction=asc')->toArray()['items'], 'id'));
    }

    public function testPublicBlogDetailRejectsPublishedPagesAndReturnsPublishedPosts(): void
    {
        $editor = $this->editor();
        $page = $this->write($editor, 'POST', 'posts', [...$this->post('managed-page'), 'kind' => 'page']);
        self::assertSame(201, $page->getStatusCode(), $page->getContent(false));
        $post = $this->write($editor, 'POST', 'posts', [...$this->post('blog-post'), 'kind' => 'post']);
        self::assertSame(201, $post->getStatusCode(), $post->getContent(false));

        self::assertSame(200, $this->get('/api/blog/posts/en/blog-post')->getStatusCode());
        self::assertSame(404, $this->get('/api/blog/posts/en/managed-page')->getStatusCode());
    }

    public function testPublicPostSelectionsExcludePagesWithoutHidingTheirRoutesOrAdminRows(): void
    {
        $editor = $this->editor();
        $category = $this->term($editor, 'categories', 'section');
        $tag = $this->term($editor, 'tags', 'topic');
        $memberships = ['categoryIds' => [$category['id']], 'tagIds' => [$tag['id']]];
        $post = $this->write($editor, 'POST', 'posts', [...$this->post('scope-post'), ...$memberships])->toArray();
        $page = $this->write($editor, 'POST', 'posts', [...$this->post('scope-page'), ...$memberships, 'kind' => 'page', 'publishedAt' => '2021-01-01T00:00:00Z'])->toArray();

        foreach (['', '?category=section', '?tag=topic', '?category=section&tag=topic'] as $filter) {
            $list = $this->get('/api/blog/posts' . $filter)->toArray();
            self::assertSame([$post['id']], array_column($list['items'], 'id'));
            self::assertSame(1, $list['total']);
            self::assertSame(1, $list['pages']);
        }
        self::assertSame([], $this->get('/api/blog/posts?page=2')->toArray()['items']);

        foreach (['categories' => $category['id'], 'tags' => $tag['id']] as $collection => $id) {
            $counts = array_column($this->get('/api/blog/' . $collection)->toArray()['items'], 'count', 'id');
            self::assertSame(1, $counts[$id]);
            $adminCounts = array_column($editor->request('GET', '/api/admin/blog/' . $collection)->toArray()['items'], 'postCount', 'id');
            self::assertSame(2, $adminCounts[$id]);
        }

        $read = self::getContainer()->get(ReadBlog::class);
        $search = $read->page('en', search: 'scope');
        self::assertSame([$post['id']], array_column($search['items'], 'id'));
        self::assertSame(1, $search['total']);
        self::assertSame([], $read->page('en', search: 'scope-page')['items']);
        $blog = self::getContainer()->get(BlogRepository::class);
        $now = self::getContainer()->get(Clock::class)->now();
        $limited = $blog->search(new PostQuery($now, 'en', null, null, null, $now, limit: 1));
        self::assertSame([$post['id']], array_column($limited['items'], 'id'), 'Kind is filtered before the limit, even when the Page is newer.');
        self::assertSame(1, $limited['total']);
        self::assertSame(1, $blog->countPosts($now, 'en', null));
        self::assertSame([$post['id']], array_column($blog->posts($now, 'en', null, 0, 1), 'id'));

        foreach (['/api/blog/feed/en', '/api/blog/feed/en?category=blog'] as $url) {
            self::assertSame(['scope-post'], array_column($this->get($url)->toArray()['items'], 'title'));
        }
        self::assertSame(['scope-post'], array_column($read->feed('en')['items'], 'title'));
        $paths = array_column($read->sitemap(), 'path');
        self::assertContains('/en/blog/scope-post', $paths);
        self::assertNotContains('/en/blog/scope-page', $paths);

        $resolved = $this->get('/api/pages/en/blog/scope-page')->toArray();
        self::assertSame($page['id'], $resolved['content']['id']);
        self::assertSame('scope-page', $resolved['content']['title']);
        // The Pages sitemap keeps the Page's own canonical route.
        self::assertStringContainsString('/en/blog/scope-page', $this->get('/api/blog/sitemap.xml')->getContent());

        foreach (['/api/admin/blog/posts', '/api/admin/content'] as $url) {
            $admin = $editor->request('GET', $url)->toArray();
            self::assertSame(2, $admin['total']);
            self::assertEqualsCanonicalizing([$post['id'], $page['id']], array_column($admin['items'], 'id'));
        }
    }

    public function testAdminSearchFoldsUnicodeEscapesWildcardsAndKeepsFiltersAndPublicVisibility(): void
    {
        $editor = $this->editor();
        $input = $this->post('studio-search');
        $input['status'] = 'draft';
        $input['translations'][0]['title'] = 'ÜBERBLICK 100%_design';
        $made = $this->write($editor, 'POST', 'posts', $input)->toArray();

        foreach (['überblick', '100%_design', 'STUDIO-SEARCH'] as $query) {
            $response = $editor->request('GET', '/api/admin/blog/posts?q=' . rawurlencode($query));
            self::assertSame(200, $response->getStatusCode(), $response->getContent(false));
            self::assertSame([$made['id']], array_column($response->toArray()['items'], 'id'));
            self::assertStringContainsString('no-store', $response->getHeaders()['cache-control'][0]);
            self::assertStringNotContainsString('searchText', $response->getContent());
        }
        self::assertSame([], $editor->request('GET', '/api/admin/blog/posts?q=100xxdesign')->toArray()['items']);
        self::assertSame([], $editor->request('GET', '/api/admin/blog/posts?q=überblick&status=published')->toArray()['items']);
        self::assertSame([], $editor->request('GET', '/api/admin/blog/posts?q=überblick&language=fr')->toArray()['items']);

        foreach ([str_repeat('x', 201), "bad\nquery"] as $invalid) {
            self::assertSame(422, $editor->request('GET', '/api/admin/blog/posts?q=' . rawurlencode($invalid))->getStatusCode());
        }
        self::assertSame([], $this->get('/api/blog/posts')->toArray()['items'], 'Admin search never makes a draft public.');
        $input['translations'][0]['title'] = 'Changed title';
        $this->write($editor, 'PUT', 'posts/' . $made['id'], [...$input, 'version' => $made['version']]);
        self::assertSame([], $editor->request('GET', '/api/admin/blog/posts?q=überblick')->toArray()['items']);
        self::assertSame([$made['id']], array_column($editor->request('GET', '/api/admin/blog/posts?q=changed')->toArray()['items'], 'id'));
    }

    public function testParentAndTagFiltersDeduplicateBeforePaginationAndCounts(): void
    {
        $editor = $this->editor();
        $parent = $this->term($editor, 'categories', 'parent');
        $child = $this->term($editor, 'categories', 'child', $parent['id']);
        $tag = $this->term($editor, 'tags', 'topic');
        $ids = [];

        for ($i = 0; $i < 12; ++$i) {
            $ids[] = $this->write($editor, 'POST', 'posts', [...$this->post('post-' . $i), 'categoryIds' => [$parent['id'], $child['id']], 'tagIds' => [$tag['id']]])->toArray()['id'];
        }
        $one = $this->get('/api/blog/posts?category=parent&tag=topic')->toArray();
        $two = $this->get('/api/blog/posts?category=parent&page=2')->toArray();
        self::assertSame(12, $one['total']);
        self::assertSame(2, $one['pages']);
        self::assertCount(10, $one['items']);
        self::assertCount(2, $two['items']);
        $actual = [...array_column($one['items'], 'id'), ...array_column($two['items'], 'id')];
        self::assertCount(12, array_unique($actual));
        sort($ids);
        sort($actual);
        self::assertSame($ids, $actual);
        self::assertSame(12, $this->get('/api/blog/posts?category=parent%2Fchild')->toArray()['total']);
        $counts = array_column($this->get('/api/blog/categories')->toArray()['items'], 'count', 'id');
        self::assertSame(12, $counts[$parent['id']]);
        self::assertSame(12, $counts[$child['id']]);
        self::assertSame(12, $this->get('/api/blog/tags')->toArray()['items'][0]['count']);
        self::assertSame(12, $this->get('/api/blog/terms/tag')->toArray()['items'][0]['count']);

        foreach (['unknown', 'parent/unknown'] as $path) {
            self::assertSame(404, $this->get('/api/blog/posts?category=' . rawurlencode($path))->getStatusCode());
        }
        self::assertSame(404, $this->get('/api/blog/posts?tag=unknown')->getStatusCode());
    }

    public function testLocalizedPathsResolveHistoryDirectlyAndRefuseDeletedTargets(): void
    {
        $editor = $this->editor();
        $parent = $this->term($editor, 'categories', 'parent');
        $child = $this->term($editor, 'categories', 'child', $parent['id']);
        $other = $this->term($editor, 'categories', 'other');
        $otherChild = $this->term($editor, 'categories', 'child', $other['id']);
        self::assertSame($child['id'], $this->get('/api/blog/categories/en/parent/child')->toArray()['id']);
        self::assertSame($otherChild['id'], $this->get('/api/blog/categories/en/other/child')->toArray()['id']);
        self::assertSame(404, $this->get('/api/blog/categories/fr/parent/child')->getStatusCode());
        $rows = [...$this->translation('child')['translations'], ['locale' => 'fr', 'name' => 'Enfant', 'slug' => 'enfant']];
        self::assertSame(200, $this->write($editor, 'PUT', 'categories/' . $child['id'], ['translations' => $rows])->getStatusCode());
        self::assertSame(404, $this->get('/api/blog/categories/fr/parent/enfant')->getStatusCode());
        self::assertSame(200, $this->write($editor, 'PUT', 'categories/' . $parent['id'], ['translations' => [...$this->translation('renamed')['translations'], ['locale' => 'fr', 'name' => 'Rubrique', 'slug' => 'rubrique']]])->getStatusCode());
        $resolved = $this->get('/api/blog/categories/fr/rubrique/enfant')->toArray();
        self::assertSame(['Rubrique', 'Enfant'], array_column($resolved['breadcrumbs'], 'name'));
        self::assertContains(['locale' => 'fr', 'path' => '/fr/blog/category/rubrique/enfant'], $resolved['alternates']);
        self::assertSame('/en/blog/category/renamed/child', $this->get('/api/blog/categories/en/parent/child')->toArray()['redirectPath']);
        self::assertSame(200, $this->write($editor, 'PUT', 'categories/' . $child['id'], ['translations' => $this->translation('latest')['translations']])->getStatusCode());
        self::assertSame('/en/blog/category/renamed/latest', $this->get('/api/blog/categories/en/parent/child')->toArray()['redirectPath']);
        $current = $editor->request('GET', '/api/admin/blog/categories/' . $child['id'])->toArray();
        self::assertSame(200, $this->write($editor, 'POST', 'categories/' . $child['id'] . '/trash', ['confirm' => true, 'usageRevision' => $current['usageRevision']])->getStatusCode());
        self::assertSame(204, $this->write($editor, 'DELETE', 'categories/' . $child['id'])->getStatusCode());
        self::assertSame(404, $this->get('/api/blog/categories/en/parent/child')->getStatusCode());
        self::assertSame(404, $this->get('/api/blog/tags/en/unknown')->getStatusCode());

        foreach (['usageRevision', 'postCount', 'missingAncestors', 'translations', 'trashed'] as $private) {
            self::assertArrayNotHasKey($private, $resolved);
        }
    }

    public function testMissingTranslationsHideOnlyTermLinksAndLaterTranslationsExposeThePath(): void
    {
        $editor = $this->editor();
        $parent = $this->term($editor, 'categories', 'parent');
        $child = $this->term($editor, 'categories', 'child', $parent['id']);
        $tag = $this->term($editor, 'tags', 'topic');
        $post = $this->write($editor, 'POST', 'posts', [...$this->post('francais', 'fr'), 'categoryIds' => [$child['id']], 'tagIds' => [$tag['id']]])->toArray();
        $this->write($editor, 'PUT', 'categories/' . $child['id'], ['translations' => [['locale' => 'fr', 'name' => 'Enfant', 'slug' => 'enfant']]]);
        $page = $this->get('/api/blog/posts/fr/francais')->toArray();
        self::assertSame([], $page['categoryIds']);
        self::assertSame([], $page['tagIds']);
        self::assertSame(1, $this->get('/api/blog/posts?locale=fr')->toArray()['total']);
        self::assertSame(404, $this->get('/api/blog/posts?locale=fr&tag=topic')->getStatusCode());
        self::assertSame(404, $this->get('/api/blog/feed/fr?category=parent%2Fenfant')->getStatusCode());
        self::assertSame(1, \count($this->get('/api/blog/feed/fr')->toArray()['items']));
        self::assertSame(200, $this->write($editor, 'PUT', 'tags/' . $tag['id'], ['translations' => [['locale' => 'fr', 'name' => 'Sujet', 'slug' => 'sujet']]])->getStatusCode());
        self::assertSame([$tag['id']], $this->get('/api/blog/posts/fr/francais')->toArray()['tagIds']);
        self::assertSame(200, $this->write($editor, 'PUT', 'categories/' . $parent['id'], ['translations' => [['locale' => 'fr', 'name' => 'Rubrique', 'slug' => 'rubrique']]])->getStatusCode());
        self::assertSame([$child['id']], $this->get('/api/blog/posts/fr/francais')->toArray()['categoryIds']);
        self::assertSame(404, $this->get('/api/blog/feed/fr?category=rubrique%2Fenfant')->getStatusCode(), 'Taxonomy metadata never creates a Pages listing.');
        self::assertCount(1, $this->get('/api/blog/feed/fr')->toArray()['items']);
        self::assertSame(1, $this->get('/api/blog/posts?locale=fr&tag=sujet&category=rubrique')->toArray()['total']);
        self::assertSame(1, $editor->request('GET', '/api/admin/blog/posts/' . $post['id'])->toArray()['version']);
    }

    public function testAdminStatusLanguageCategoryAndTagFiltersRunOnTheServer(): void
    {
        $editor = $this->editor();
        $category = $this->term($editor, 'categories', 'section');
        $tag = $this->term($editor, 'tags', 'topic');
        $this->write($editor, 'POST', 'posts', $this->post('live'));
        $draft = $this->write($editor, 'POST', 'posts', [...$this->post('draft', 'fr'), 'status' => 'draft', 'categoryIds' => [$category['id']], 'tagIds' => [$tag['id']]])->toArray();
        $scheduled = $this->write($editor, 'POST', 'posts', [...$this->post('scheduled'), 'publishedAt' => '2031-03-05T00:00:00Z'])->toArray();
        $result = $editor->request('GET', '/api/admin/blog/posts?status=draft&language=fr&category=' . $category['id'] . '&tag=' . $tag['id'])->toArray();
        self::assertSame(1, $result['total']);
        self::assertSame($draft['id'], $result['items'][0]['id']);
        self::assertSame('draft', $result['items'][0]['publicationState']);
        $planned = $editor->request('GET', '/api/admin/blog/posts?status=scheduled')->toArray();
        self::assertSame(1, $planned['total']);
        self::assertSame($scheduled['id'], $planned['items'][0]['id']);
        self::assertSame('scheduled', $planned['items'][0]['publicationState']);
        self::assertSame('published', $planned['items'][0]['status']);
        self::assertSame(1, $editor->request('GET', '/api/admin/blog/posts?status=published')->toArray()['total']);
        self::assertSame(422, $editor->request('GET', '/api/admin/blog/posts?status=other')->getStatusCode());
        self::assertSame(1, $this->get('/api/blog/posts')->toArray()['total']);
        self::assertSame(0, $this->get('/api/blog/posts?locale=fr')->toArray()['total']);
    }

    public function testScheduledPostBecomesVisibleAtTheExactClockBoundaryAndFeedRevisionIsStable(): void
    {
        $clock = new MutableClock();
        $editor = $this->editor($clock);
        $parent = $this->term($editor, 'categories', 'parent');
        $child = $this->term($editor, 'categories', 'child', $parent['id']);
        $this->write($editor, 'POST', 'posts', [...$this->post('live'), 'categoryIds' => [$child['id']]]);
        $future = $this->write($editor, 'POST', 'posts', [...$this->post('future'), 'publishedAt' => '2031-03-04T10:00:10Z', 'categoryIds' => [$child['id']]])->toArray();
        $this->write($editor, 'POST', 'posts', [...$this->post('draft'), 'status' => 'draft', 'publishedAt' => '2031-03-04T10:00:05Z']);
        $feed = $this->get('/api/blog/feed/en?category=blog');
        self::assertSame(200, $feed->getStatusCode(), $feed->getContent(false));
        self::assertCount(1, $feed->toArray()['items']);
        self::assertStringStartsWith('http://localhost/', $feed->toArray()['items'][0]['url']);
        self::assertStringContainsString('no-cache', $feed->getHeaders()['cache-control'][0]);
        $hidden = $this->get('/api/blog/posts/en/future');
        self::assertSame(404, $hidden->getStatusCode());
        self::assertStringContainsString('no-store', $hidden->getHeaders(false)['cache-control'][0]);
        self::assertSame([], $this->get('/api/blog/feed/fr')->toArray()['items']);
        self::assertSame(404, $this->get('/api/blog/feed/fr?category=parent')->getStatusCode());
        $clock->advance(9);
        $cached = $this->get('/api/blog/feed/en?category=blog', ['If-None-Match' => $feed->getHeaders()['etag'][0]]);
        self::assertSame(304, $cached->getStatusCode());
        self::assertStringContainsString('no-cache', $cached->getHeaders(false)['cache-control'][0]);
        $clock->advance(1);
        $due = $this->get('/api/blog/feed/en?category=blog', ['If-None-Match' => $feed->getHeaders()['etag'][0]]);
        self::assertSame(200, $due->getStatusCode());
        self::assertCount(2, $due->toArray()['items']);
        self::assertSame('2031-03-04T10:00:10+00:00', $due->toArray()['updatedAt']);
        self::assertStringContainsString('max-age=60', $due->getHeaders()['cache-control'][0]);
        self::assertStringContainsString('no-cache', $due->getHeaders()['cache-control'][0]);
        self::assertSame(200, $this->get('/api/blog/posts/en/future')->getStatusCode());
        self::assertSame(2, $this->get('/api/blog/posts?category=parent')->toArray()['total']);
        self::assertStringContainsString('/en/blog/future', $this->get('/api/blog/sitemap.xml')->getContent());
        self::assertStringNotContainsString('/blog/category/', $this->get('/api/blog/sitemap.xml')->getContent());
        $clock->advance(60);
        $edited = $this->post('renamed-future');
        $edited['publishedAt'] = '2031-03-04T10:00:10Z';
        $edited['version'] = $future['version'];
        self::assertSame(200, $this->write($editor, 'PUT', 'posts/' . $future['id'], $edited)->getStatusCode());
        $entry = array_find($this->get('/api/blog/feed/en')->toArray()['items'], static fn (array $entry): bool => str_ends_with($entry['url'], '/future'));
        self::assertNotNull($entry);
        self::assertSame('2031-03-04T10:01:10+00:00', $entry['updatedAt']);
        self::assertStringEndsWith('/future', $entry['url'], 'Content slugs never silently rename an independently managed Page URL.');

        foreach (['version', 'status', 'bodyMarkdown', 'teaserMediaId'] as $private) {
            self::assertArrayNotHasKey($private, $entry);
        }
    }

    public function testResponseIssuedBeforeANewScheduleRequiresRevalidationAndChangesWhenDue(): void
    {
        $clock = new MutableClock();
        $editor = $this->editor($clock);
        $empty = $this->get('/api/blog/feed/en');
        self::assertSame([], $empty->toArray()['items']);
        self::assertStringContainsString('no-cache', $empty->getHeaders()['cache-control'][0]);
        $this->write($editor, 'POST', 'posts', [...$this->post('new-schedule'), 'publishedAt' => '2031-03-04T10:00:05Z']);
        $clock->advance(5);
        $due = $this->get('/api/blog/feed/en', ['If-None-Match' => $empty->getHeaders()['etag'][0]]);
        self::assertSame(200, $due->getStatusCode());
        self::assertCount(1, $due->toArray()['items']);
        self::assertStringEndsWith('/new-schedule', $due->toArray()['items'][0]['url']);
        self::assertStringContainsString('no-cache', $due->getHeaders()['cache-control'][0]);
    }

    public function testListingTopicsHaveLocalCountsSeoAlternatesAndNoUnpublishedCanary(): void
    {
        $editor = $this->editor();
        $tag = $this->term($editor, 'tags', 'topic');
        $this->write($editor, 'PUT', 'tags/' . $tag['id'], ['translations' => array_map(static fn (string $locale): array => ['locale' => $locale, 'name' => 'Topic', 'slug' => 'topic'], ['en', 'de', 'fr', 'pl'])]);
        $thin = $this->term($editor, 'tags', 'thin');
        $canary = $this->term($editor, 'tags', 'canary-private-topic');
        $members = [];

        for ($i = 0; $i < 5; ++$i) {
            $body = $this->post('topic-' . $i);

            if ($i < 2) {
                $body['translations'][] = $this->post('thema-' . $i, 'de')['translations'][0];
            }
            $post = $this->write($editor, 'POST', 'posts', [...$body, 'publishedAt' => $i < 2 ? '2021-01-01T00:00:00Z' : '2020-01-01T00:00:00Z', 'tagIds' => [$tag['id'], ...($i < 2 ? [$thin['id']] : [])]])->toArray();
            $members[] = $this->fixtureContentPage($post['id']);
        }
        $listing = $this->fixtureListing();
        $store = self::getContainer()->get(\App\Core\Site\Application\PageStore::class);
        $store->run(fn () => self::getContainer()->get(Trees::class)->run('nav:main', static function () use ($store, $listing, $members): void {
            $store->fence();
            $store->save(new \App\Core\Site\Domain\ManagedPage($listing->id, $listing->ownerId, 'listing', $listing->labels, $listing->slugs, null, array_slice($members, 0, 3), published: true, version: $listing->version + 1));
        }));
        $parent = $this->topicListing('Magazine', []);
        $this->topicListing('News', array_slice($members, 3), $parent->ownerId);

        foreach ([['status' => 'draft'], ['publishedAt' => '2099-01-01T00:00:00Z'], ['visibleUntil' => '2021-01-01T00:00:00Z']] as $i => $visibility) {
            $this->write($editor, 'POST', 'posts', [...$this->post('private-' . $i), ...$visibility, 'tagIds' => [$canary['id']]]);
        }
        $blog = $this->get('/api/pages/en/blog')->toArray();
        self::assertSame([3, 2], array_column($blog['tags'], 'count'));
        $news = $this->get('/api/pages/en/magazine/news')->toArray();
        self::assertSame([2], array_column($news['tags'], 'count'));
        self::assertSame('/en/magazine/news/tag/topic', $news['items'][0]['tags'][0]['href']);
        self::assertSame('/en/magazine/tag/topic', $this->get('/api/pages/en/magazine')->toArray()['items'][0]['tags'][0]['href']);
        self::assertSame([2], array_column($this->get('/api/pages/en/magazine')->toArray()['tags'], 'count'), 'A listing includes its sub-listing members.');
        self::assertSame(5, array_column($this->get('/api/blog/tags')->toArray()['items'], 'count', 'id')[$tag['id']]);
        self::assertSame('/en/blog/tag/topic', $blog['tags'][0]['href']);
        self::assertNull($blog['tag']);
        $keys = array_keys($blog['tags'][0]);
        sort($keys);
        self::assertSame(['count', 'href', 'id', 'name', 'slug'], $keys);
        self::assertSame('/en/blog/tag/topic', $blog['items'][0]['tags'][1]['href']);
        $article = $this->get('/api/pages/en/blog/topic-0')->toArray();
        self::assertSame('/en/blog/tag/topic', $article['content']['tags'][1]['href']);
        $keys = array_keys($article['content']['tags'][1]);
        sort($keys);
        self::assertSame(['href', 'id', 'name', 'slug'], $keys);
        self::assertSame('/en/blog/tag/topic', $this->get('/api/blog/posts/en/topic-0')->toArray()['tags'][1]['href']);
        $view = $this->get('/api/pages/en/blog/tag/topic')->toArray();
        self::assertSame(3, $view['total']);
        self::assertSame($blog['tags'], $view['tags']);
        self::assertSame($blog['breadcrumbs'], $view['breadcrumbs']);
        self::assertSame(['indexable' => true, 'canonicalPath' => '/en/blog/tag/topic', 'alternates' => [['locale' => 'en', 'path' => '/en/blog/tag/topic']]], $view['seo']);
        self::assertSame(['en', 'de'], array_column($view['tag']['alternates'], 'locale'));
        $german = $this->get('/api/pages/de/blog/tag/topic')->toArray();
        self::assertSame(2, $german['tag']['count']);
        self::assertSame(['indexable' => false, 'canonicalPath' => null, 'alternates' => []], $german['seo']);
        self::assertSame($view['tag']['alternates'], $german['tag']['alternates']);
        $sitemap = $this->get('/api/blog/sitemap')->toArray()['items'];
        self::assertContains('/en/blog/tag/topic', array_column($sitemap, 'path'));
        $sitemapTag = array_find($sitemap, static fn (array $row): bool => '/en/blog/tag/topic' === $row['path']);
        self::assertSame([['locale' => 'en', 'path' => '/en/blog/tag/topic']], $sitemapTag['alternates']);

        $xml = $this->get('/sitemap.xml')->getContent();
        self::assertStringContainsString('/en/blog/tag/topic', $xml);

        foreach (['/de/blog/tag/topic', '/en/magazine/news/tag/topic', '/en/magazine/tag/topic', '/en/blog/tag/thin'] as $absent) {
            self::assertStringNotContainsString($absent, $xml);
            self::assertNotContains($absent, array_column($sitemap, 'path'));
        }

        foreach (['fr', 'pl'] as $locale) {
            self::assertSame([], $this->get('/api/blog/tags?locale=' . $locale)->toArray()['items']);
            self::assertSame([], $this->get('/api/pages/' . $locale . '/blog')->toArray()['tags']);
            self::assertSame(404, $this->get('/api/pages/' . $locale . '/blog/tag/topic')->getStatusCode());
        }

        foreach ($this->get('/api/blog/tags')->toArray()['items'] as $publicTag) {
            $keys = array_keys($publicTag);
            sort($keys);
            self::assertSame(['count', 'depth', 'href', 'id', 'kind', 'locale', 'name', 'parentId', 'path', 'slug', 'sortOrder'], $keys);
            self::assertSame('tag', $publicTag['kind']);
            self::assertSame('en', $publicTag['locale']);
            self::assertNull($publicTag['parentId']);
            self::assertSame(0, $publicTag['depth']);
            self::assertSame(0, $publicTag['sortOrder']);
            self::assertSame($publicTag['slug'], $publicTag['path']);
            self::assertSame('/en/blog/tag/' . $publicTag['slug'], $publicTag['href']);
            $term = $this->get('/api/blog/tags/en/' . $publicTag['slug'])->toArray();
            self::assertSame($publicTag['href'], $term['href']);
            self::assertSame($publicTag['path'], $term['path']);
            self::assertNull($term['redirectPath']);
        }

        foreach (['/api/blog/tags', '/api/pages/en/blog', '/api/blog/posts', '/api/pages/en/blog/topic-0', '/api/blog/sitemap.xml'] as $channel) {
            self::assertStringNotContainsString('canary-private-topic', $this->get($channel)->getContent());
        }
        self::assertSame(404, $this->get('/api/blog/tags/en/canary-private-topic')->getStatusCode());
        self::assertSame(404, $this->get('/api/pages/en/blog/tag/canary-private-topic')->getStatusCode());

        foreach (array_slice($blog['items'], 0, 2) as $i => $item) {
            $response = $editor->request('POST', '/api/admin/content/' . $item['id'] . '/languages/de/state', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['to' => 'draft']]);
            self::assertSame(200, $response->getStatusCode(), $response->getContent(false));
            self::assertSame(1 - $i, array_column($this->get('/api/blog/tags?locale=de')->toArray()['items'], 'count', 'id')[$tag['id']] ?? 0);
        }
        self::assertSame([], $this->get('/api/pages/de/blog')->toArray()['tags']);
        self::assertSame(404, $this->get('/api/pages/de/blog/tag/topic')->getStatusCode());
        self::assertSame(['en'], array_column($this->get('/api/pages/en/blog/tag/topic')->toArray()['tag']['alternates'], 'locale'));
    }

    public function testTagViewPaginationValidationAndListingAliases(): void
    {
        $editor = $this->editor();
        $tag = $this->term($editor, 'tags', 'former');
        self::assertSame(200, $this->write($editor, 'PUT', 'tags/' . $tag['id'], $this->translation('current'))->getStatusCode());
        $old = $this->term($editor, 'tags', 'old-en');

        for ($i = 0; $i < 21; ++$i) {
            $this->write($editor, 'POST', 'posts', [...$this->post('paged-' . $i), 'tagIds' => [$tag['id']]]);
        }
        $unplaced = $editor->request('POST', '/api/admin/blog/posts', ['headers' => ['Origin' => 'http://localhost'], 'json' => [...$this->post('unplaced'), 'tagIds' => [$tag['id']]]]);
        self::assertSame(201, $unplaced->getStatusCode(), $unplaced->getContent(false));
        $admin = $this->client();
        self::signInAs($admin, self::staff('unplace@example.invalid'));
        $this->removePlacement($admin, $unplaced->toArray()['id']);
        self::assertNull($this->get('/api/blog/posts/en/unplaced')->toArray()['tags'][0]['href']);
        $first = $this->get('/api/pages/en/blog/tag/current')->toArray();
        $second = $this->get('/api/pages/en/blog/tag/current?page=2')->toArray();
        self::assertSame([21, 2, 2], [$second['total'], $second['page'], $second['pages']]);
        self::assertCount(20, $first['items']);
        self::assertCount(1, $second['items']);
        self::assertCount(21, array_unique([...array_column($first['items'], 'id'), ...array_column($second['items'], 'id')]));
        self::assertSame('/en/blog/tag/current?page=2', $second['seo']['canonicalPath']);
        self::assertSame('/en/blog/tag/current', $this->get('/api/pages/en/blog/tag/former')->toArray()['redirectTo']);
        self::assertStringNotContainsString('/tag/former', $this->get('/api/blog/sitemap.xml')->getContent());
        self::assertStringContainsString('/tag/current', $this->get('/api/blog/sitemap.xml')->getContent(), 'Only the current tag address enters the sitemap.');
        $this->topicListing('Empty', []);
        self::assertSame(200, $this->write($editor, 'POST', 'tags/' . $old['id'] . '/merge', ['targetId' => $tag['id'], 'confirm' => true, 'usageRevision' => $old['usageRevision']])->getStatusCode());
        self::assertSame('/en/blog/tag/current', $this->get('/api/pages/en/blog/tag/old-en')->toArray()['redirectTo']);
        self::assertSame('/en/blog/tag/current', $this->get('/api/blog/tags/en/old-en')->toArray()['redirectPath']);
        $this->term($editor, 'tags', 'old-en');
        self::assertSame($tag['id'], self::getContainer()->get(\App\Core\Blog\Application\TaxonomyRepository::class)->alias('en', 'old-en', 'tag'));
        self::assertNull(self::getContainer()->get(\App\Core\Site\Application\PageContent::class)->tagAlias('en', 'old-en'));
        self::assertSame(404, $this->get('/api/pages/en/blog/tag/old-en')->getStatusCode(), 'A live replacement without a post in Blog wins over its existing alias.');

        foreach (['blog/tag/current?page=3', 'blog/tag/unknown-topic', 'blog/tag/invalid--slug', 'blog/tag/' . str_repeat('x', 161), 'empty/tag/old-en', 'blog/paged-0/tag/current'] as $path) {
            $response = $this->get('/api/pages/en/' . $path);
            self::assertSame(404, $response->getStatusCode(), $path);
            self::assertStringNotContainsString(explode('?', basename($path))[0], $response->getContent(false));
        }
        // A stored address wins over the dynamic tag view.
        $group = $this->topicListing('Tag', [], $this->fixtureListing()->ownerId);
        $shadow = $this->topicListing('Current', [], $group->ownerId);
        self::assertSame($shadow->id, $this->get('/api/pages/en/blog/tag/current')->toArray()['id']);
        self::assertNull($this->get('/api/pages/en/blog')->toArray()['items'][0]['tags'][0]['href']);
        self::assertSame('/en/blog/tag/current', $this->get('/api/blog/tags/en/current')->toArray()['href'], 'With no addressable tag view, the legacy string fallback remains.');
        $this->topicListing('Other', [...array_column($first['items'], 'pageId'), ...array_column($second['items'], 'pageId')]);
        $term = $this->get('/api/blog/tags/en/current')->toArray();
        self::assertSame('/en/other/tag/current', $term['href'], 'The first shadowed listing is skipped for the next addressable view.');
        self::assertSame('current', $term['path']);
        self::assertSame('/en/other/tag/current', array_column($this->get('/api/blog/tags')->toArray()['items'], 'href', 'id')[$tag['id']]);
    }

    public function testTagAliasFallbackRequiresANonemptyViewAndAListingAddress(): void
    {
        $editor = $this->editor();
        $tag = $this->term($editor, 'tags', 'topic');
        $post = $this->write($editor, 'POST', 'posts', [...$this->post('translated'), 'tagIds' => [$tag['id']], 'translations' => [$this->post('translated')['translations'][0], $this->post('uebersetzt', 'de')['translations'][0]]])->toArray();
        $member = $this->fixtureContentPage($post['id']);
        $this->topicListing('German', [$member], locales: ['de']);
        $repository = self::getContainer()->get(\App\Core\Blog\Application\TaxonomyRepository::class);

        foreach (['de', 'fr'] as $locale) {
            $repository->remember(new \App\Core\Blog\Domain\TermAlias($tag['id'], $locale, 'old-topic', 'tag'));
        }
        self::assertSame('/en/blog/tag/topic', $this->get('/api/pages/de/blog/tag/old-topic')->toArray()['redirectTo']);
        self::assertSame('/en/blog/tag/topic', $this->get('/api/pages/fr/blog/tag/old-topic')->toArray()['redirectTo']);
        self::assertSame(404, $this->get('/api/pages/de/german/tag/old-topic')->getStatusCode(), 'The fallback language has no address for this listing.');
        self::assertSame(404, $this->get('/api/pages/de/blog/tag/topic')->getStatusCode(), 'A missing tag translation is never a live view.');
        self::assertSame(200, $this->write($editor, 'PUT', 'tags/' . $tag['id'], ['translations' => [...$this->translation('topic')['translations'], ['locale' => 'de', 'name' => 'Thema', 'slug' => 'thema']]])->getStatusCode());
        self::assertSame(200, $this->write($editor, 'PUT', 'tags/' . $tag['id'], ['translations' => [...$this->translation('current')['translations'], ['locale' => 'de', 'name' => 'Aktuell', 'slug' => 'aktuell']]])->getStatusCode());
        self::assertSame('/de/blog/tag/aktuell', $this->get('/api/pages/de/blog/tag/thema')->toArray()['redirectTo']);
        self::assertSame(200, $this->write($editor, 'PUT', 'tags/' . $tag['id'], $this->translation('current'))->getStatusCode());

        foreach (['thema', 'aktuell'] as $slug) {
            self::assertSame(404, $this->get('/api/blog/tags/de/' . $slug)->getStatusCode());
            self::assertSame(404, $this->get('/api/pages/de/blog/tag/' . $slug)->getStatusCode(), 'A renamed address never falls back when its translation is removed.');
        }
        self::assertSame('/en/blog/tag/current', $this->get('/api/pages/de/blog/tag/old-topic')->toArray()['redirectTo'], 'Merged aliases retain their language fallback.');
        self::assertSame('/en/blog/tag/current', $this->get('/api/blog/tags/de/old-topic')->toArray()['redirectPath']);
    }

    /** @return array<string, mixed> */
    private function translation(string $slug): array
    {
        return ['translations' => [['locale' => 'en', 'name' => ucfirst($slug), 'slug' => $slug]]];
    }

    /** @param list<string> $members
     * @param list<string> $locales */
    private function topicListing(string $label, array $members, ?string $parent = null, array $locales = ['en']): \App\Core\Site\Domain\ManagedPage
    {
        $pages = self::getContainer()->get(\App\Core\Site\Application\PageStore::class);

        return $pages->run(fn () => self::getContainer()->get(Trees::class)->run('nav:main', function () use ($pages, $label, $members, $parent, $locales): \App\Core\Site\Domain\ManagedPage {
            $pages->fence();
            $id = \Symfony\Component\Uid\Uuid::v7()->toRfc4122();
            $owner = \Symfony\Component\Uid\Uuid::v7()->toRfc4122();
            $page = new \App\Core\Site\Domain\ManagedPage($id, $owner, 'listing', array_fill_keys($locales, $label), array_fill_keys($locales, ['slug' => strtolower($label), 'automatic' => false]), null, $members, published: true);
            self::getContainer()->get(Trees::class)->insertChild('nav:main', $owner, $parent);
            self::getContainer()->get(\App\Core\Site\Application\NavigationStore::class)->save(new \App\Core\Site\Domain\NavigationEntry($owner, $page->labels, 'managed', $id));
            $pages->save($page);

            return $page;
        }));
    }

    /** @return array<string, mixed> */
    private function term(Client $editor, string $kind, string $slug, ?string $parent = null): array
    {
        $response = $this->write($editor, 'POST', $kind, $this->translation($slug) + (null === $parent ? [] : ['parentId' => $parent]));
        self::assertSame(201, $response->getStatusCode(), $response->getContent(false));

        return $response->toArray();
    }

    /** @return array<string, mixed> */
    private function post(string $slug, string $locale = 'en'): array
    {
        return ['status' => 'published', 'publishedAt' => '2020-01-01T00:00:00Z', 'translations' => [['locale' => $locale, 'title' => $slug, 'slug' => $slug, 'excerpt' => 'Synthetic summary', 'bodyMarkdown' => 'Synthetic body']]];
    }

    private function editor(?MutableClock $clock = null): Client
    {
        $client = $this->client();

        if ($clock instanceof MutableClock) {
            self::getContainer()->set(Clock::class, $clock);
        }
        self::getContainer()->get(DefaultCategorySeeder::class)->seed();
        $this->fixtureListing();
        self::signInAs($client, self::staff(uniqid('blog-read-', true) . '@example.org', profiles: [Profile::Editorial]));

        return $client;
    }

    private function client(): Client
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();

        return $client;
    }

    /** @param array<string, string> $headers */
    private function get(string $path, array $headers = []): ResponseInterface
    {
        // A fresh visitor cookie jar shares the injected Clock/kernel without rebooting it.
        $browser = new KernelBrowser(self::$kernel ?? throw new \LogicException('The test kernel must be booted.'));
        $browser->disableReboot();
        $visitor = new Client($browser, ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);

        return $visitor->request('GET', $path, ['headers' => $headers]);
    }

    /** @param array<string, mixed> $body */
    private function write(Client $client, string $method, string $path, array $body = []): ResponseInterface
    {
        $response = $client->request($method, '/api/admin/blog/' . $path, ['headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'application/json'], 'body' => json_encode($body, \JSON_THROW_ON_ERROR)]);

        if ('POST' === $method && 'posts' === $path && 201 === $response->getStatusCode()) {
            $this->fixtureContentPage($response->toArray()['id']);
        }

        return $response;
    }
}
