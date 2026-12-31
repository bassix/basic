<?php

declare(strict_types=1);

namespace App\Tests\Functional\Blog;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Blog\Application\BlogRepository;
use App\Core\Blog\Application\PublicLanguages;
use App\Core\Blog\Application\ReadTaxonomy;
use App\Core\Shared\Application\Clock;
use App\Core\Site\Application\PageContent;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\BlogPermissions;
use App\Tests\Support\FixedClock;
use App\Tests\Support\ManagedPageFixtures;
use App\Tests\Support\MutableClock;
use App\Tests\Support\StaffAccounts;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\KernelBrowser;
use Symfony\Contracts\HttpClient\ResponseInterface;

#[Group('critical')]
final class VisibilityPeriodTest extends ApiTestCase
{
    use StaffAccounts;
    use ManagedPageFixtures;

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    /** @return iterable<string, array{bool, string}> */
    public static function models(): iterable
    {
        foreach ([false, true] as $managed) {
            foreach (['page', 'post'] as $kind) {
                yield ($managed ? 'snapshot ' : 'legacy ') . $kind => [$managed, $kind];
            }
        }
    }

    #[DataProvider('models')]
    public function testItemBoundariesControlEveryPublicReaderWithoutASave(bool $managed, string $kind): void
    {
        [$editor, $clock] = $this->editor();
        $body = $this->body($kind);
        $created = $this->save($editor, null, $body)->toArray();
        $id = $created['id'];
        $this->fixtureContentPage($id);

        if ($managed) {
            $this->manage($editor, $id);
        }
        $period = ['visibleFrom' => '2031-03-04T10:00:01Z', 'visibleUntil' => '2031-03-04T10:00:03Z'];
        $saved = $this->save($editor, $id, [...$body, ...$period, 'version' => 1]);
        self::assertSame(200, $saved->getStatusCode(), $saved->getContent(false));
        $validators = [];
        $wasVisible = false;

        foreach (['scheduled', 'published', 'published', 'expired'] as $state) {
            $visible = 'published' === $state;
            $admin = $editor->request('GET', '/api/admin/blog/posts/' . $id)->toArray();
            self::assertSame($state, $admin['publicationState']);
            self::assertSame('2031-03-04T10:00:01+00:00', $admin['visibleFrom']);
            self::assertSame('2031-03-04T10:00:03+00:00', $admin['visibleUntil']);
            self::assertSame($state, $editor->request('GET', '/api/admin/content/' . $id)->toArray()['publicationState']);
            self::assertSame(1, $editor->request('GET', '/api/admin/content?status=' . $state)->toArray()['total']);
            $summary = $editor->request('GET', '/api/admin/content-summary')->toArray();
            self::assertSame($visible ? 1 : 0, $summary['post' === $kind ? 'posts' : 'pages']['published']);
            self::assertSame($admin['visibleFrom'], $summary['recent'][0]['visibleFrom']);

            $post = self::getContainer()->get(BlogRepository::class)->post($id);
            self::assertNotNull($post);
            $languages = self::getContainer()->get(PublicLanguages::class);
            self::assertSame($visible ? ['de', 'en'] : [], $languages->of($post));
            self::assertSame(!$visible, in_array($id, $languages->hiddenIn('en'), true));
            self::assertSame($visible, null !== $languages->contentBySlug('en', 'period-canary'));

            $page = $this->get('/api/pages/en/blog/period-canary', $visible ? [] : ['If-None-Match' => $validators['page'] ?? '"old"']);
            self::assertSame($visible ? 200 : 404, $page->getStatusCode(), $page->getContent(false));

            if ($visible) {
                self::assertSame(['de', 'en'], array_column($page->toArray()['alternates'], 'locale'));
                $validators['page'] = $page->getHeaders()['etag'][0];
            }
            $list = $this->get('/api/blog/posts');
            self::assertSame($visible && 'post' === $kind ? 1 : 0, $list->toArray()['total']);
            self::assertCount($visible && 'post' === $kind ? 1 : 0, $list->toArray()['items']);
            $listing = $this->get('/api/pages/en/blog');
            self::assertSame($visible ? 1 : 0, $listing->toArray()['total']);
            self::assertSame($visible, str_contains($listing->getContent(), 'period-canary'));

            foreach (['/api/blog/feed/en', '/api/blog/sitemap', '/api/blog/sitemap.xml'] as $path) {
                $response = $this->get($path);
                self::assertSame($visible && ('/api/blog/feed/en' !== $path || 'post' === $kind), str_contains($response->getContent(), 'period-canary'));
                $etag = $response->getHeaders()['etag'][0];

                if (isset($validators[$path]) && $visible !== $wasVisible && ('/api/blog/feed/en' !== $path || 'post' === $kind)) {
                    self::assertNotSame($validators[$path], $etag);
                    self::assertSame(200, $this->get($path, ['If-None-Match' => $validators[$path]])->getStatusCode());
                }
                $validators[$path] = $etag;
                $this->noPeriodLeak($response);
            }
            $wasVisible = $visible;

            foreach ([$page, $list, $listing] as $response) {
                $this->noPeriodLeak($response);
            }
            $clock->advance(1);
        }
        // An omitted item key preserves the period; clearing it takes effect without republishing languages.
        $kept = $this->save($editor, $id, [...$body, 'version' => 2])->toArray();
        self::assertSame('expired', $kept['publicationState']);
        self::assertSame(200, $this->save($editor, $id, [...$body, 'version' => 3, 'visibleFrom' => null, 'visibleUntil' => null])->getStatusCode());
        self::assertSame(200, $this->get('/api/pages/en/blog/period-canary')->getStatusCode());
    }

    /** @return iterable<string, array{bool}> */
    public static function blockModels(): iterable
    {
        yield 'stored blocks' => [false];

        yield 'published snapshot' => [true];
    }

    public function testTaxonomyCountsAndSitemapFollowBothPeriodBoundaries(): void
    {
        [$editor, $clock] = $this->editor();
        $ids = [];

        foreach (['tags', 'categories'] as $collection) {
            $response = $editor->request('POST', '/api/admin/blog/' . $collection, ['json' => ['translations' => [['locale' => 'en', 'name' => 'Period', 'slug' => 'period-taxonomy']]]]);
            self::assertSame(201, $response->getStatusCode(), $response->getContent(false));
            $ids[$collection] = $response->toArray()['id'];
        }
        self::assertSame(201, $this->save($editor, null, [...$this->body('post'), 'tagIds' => [$ids['tags']], 'categoryIds' => [$ids['categories']], 'visibleFrom' => '2031-03-04T10:00:01Z', 'visibleUntil' => '2031-03-04T10:00:03Z'])->getStatusCode());

        foreach ([0, 1, 1, 0] as $count) {
            foreach ($ids as $collection => $id) {
                $items = $this->get('/api/blog/' . $collection . '?locale=en')->toArray()['items'];
                self::assertSame($count, array_column($items, 'count', 'id')[$id] ?? 0);

                if ('tags' === $collection && 0 === $count) {
                    self::assertSame([], $items);
                }
            }
            self::assertCount($count, self::getContainer()->get(ReadTaxonomy::class)->sitemap(), 'Only category addresses remain in the taxonomy sitemap.');
            $clock->advance(1);
        }
    }

    public function testCopyDropsItemPeriodWithoutPublicationPermission(): void
    {
        [$editor] = $this->editor();
        $source = $this->save($editor, null, [...$this->body('page'), 'visibleFrom' => '2031-03-04T10:00:01Z', 'visibleUntil' => '2031-03-04T10:00:03Z'])->toArray();
        self::getContainer()->get(BlogPermissions::class)->publish = false;
        $id = self::getContainer()->get(PageContent::class)->copy($source['id']);
        $copy = $editor->request('GET', '/api/admin/blog/posts/' . $id)->toArray();
        self::assertNotSame($source['id'], $id);
        self::assertSame('draft', $copy['status']);
        self::assertNull($copy['publishedAt']);
        self::assertNull($copy['visibleFrom']);
        self::assertNull($copy['visibleUntil']);
        self::assertSame($source, $editor->request('GET', '/api/admin/blog/posts/' . $source['id'])->toArray());
    }

    #[DataProvider('blockModels')]
    public function testBlockBoundariesChangePublicBlocksAndEtagsButKeepPreviewAndSnapshots(bool $managed): void
    {
        [$editor, $clock] = $this->editor();
        $block = ['type' => 'text', 'translations' => ['en' => ['body' => 'BLOCK-CANARY']], 'visibleFrom' => '2031-03-04T11:00:01+01:00', 'visibleUntil' => '2031-03-04T10:00:03Z'];
        $body = [...$this->body('page'), 'blocks' => [$block]];
        $created = $this->save($editor, null, $body)->toArray();
        $id = $created['id'];
        $this->fixtureContentPage($id);
        self::assertSame('2031-03-04T10:00:01+00:00', $created['blocks'][0]['visibleFrom']);
        self::assertSame('2031-03-04T10:00:03+00:00', $created['blocks'][0]['visibleUntil']);

        if ($managed) {
            $this->manage($editor, $id);
        }
        $etag = null;
        $previous = null;

        foreach ([0, 1, 1, 0] as $count) {
            $page = $this->get('/api/pages/en/blog/period-canary');
            self::assertSame(200, $page->getStatusCode());
            self::assertCount($count, $page->toArray()['content']['blocks']);
            self::assertSame($count > 0, str_contains($page->getContent(), 'BLOCK-CANARY'));
            $this->noPeriodLeak($page);
            $next = $page->getHeaders()['etag'][0];

            if (null !== $etag && $count !== $previous) {
                self::assertNotSame($etag, $next);
                self::assertSame(200, $this->get('/api/pages/en/blog/period-canary', ['If-None-Match' => $etag])->getStatusCode());
            }
            self::assertSame(304, $this->get('/api/pages/en/blog/period-canary', ['If-None-Match' => $next])->getStatusCode());
            $etag = $next;
            $previous = $count;
            $preview = $editor->request('POST', '/api/admin/blog/blocks-preview', ['json' => ['locale' => 'en', 'blocks' => [$block]]]);
            self::assertCount(1, $preview->toArray()['blocks']);
            self::assertSame(0, $this->get('/api/blog/posts')->toArray()['total']);
            self::assertCount(0, $this->get('/api/blog/feed/en')->toArray()['items']);
            self::assertStringContainsString('period-canary', $this->get('/api/blog/sitemap')->getContent());
            self::assertSame(['de', 'en'], array_column($page->toArray()['alternates'], 'locale'));
            $clock->advance(1);
        }
        // A block period is a content change: writing alone suffices and a full replacement clears omitted keys.
        self::getContainer()->get(BlogPermissions::class)->publish = false;
        unset($block['visibleFrom'], $block['visibleUntil']);
        $saved = $this->save($editor, $id, [...$body, 'version' => 1, 'blocks' => [$block]]);
        self::assertSame(200, $saved->getStatusCode(), $saved->getContent(false));
        self::assertNull($saved->toArray()['blocks'][0]['visibleFrom']);
        self::assertNull($saved->toArray()['blocks'][0]['visibleUntil']);
        self::assertCount($managed ? 0 : 1, $this->get('/api/pages/en/blog/period-canary')->toArray()['content']['blocks']);

        if ($managed) {
            self::getContainer()->get(BlogPermissions::class)->publish = true;
            $this->manage($editor, $id);
            self::assertCount(1, $this->get('/api/pages/en/blog/period-canary')->toArray()['content']['blocks']);
        }
    }

    public function testUnauthorizedAndInvalidChangesStoreNothing(): void
    {
        [$editor] = $this->editor();
        $body = [...$this->body('page'), 'visibleFrom' => '2031-03-04T09:00:00Z', 'visibleUntil' => '2031-03-04T13:00:00Z'];
        $id = $this->save($editor, null, $body)->toArray()['id'];
        $before = $editor->request('GET', '/api/admin/blog/posts/' . $id)->toArray();
        self::getContainer()->get(BlogPermissions::class)->publish = false;

        foreach (['visibleFrom', 'visibleUntil'] as $key) {
            foreach (['2031-03-04T12:00:00Z', null] as $value) {
                self::assertSame(403, $this->save($editor, $id, [...$body, 'version' => 1, $key => $value])->getStatusCode());
                self::assertSame($before, $editor->request('GET', '/api/admin/blog/posts/' . $id)->toArray());
            }
        }
        self::getContainer()->get(BlogPermissions::class)->publish = true;

        foreach ([['visibleFrom' => 'PRIVATE-CANARY'], ['visibleUntil' => '2031-02-30T10:00:00Z'], ['visibleFrom' => '2031-03-04T10:00:00.1Z'], ['visibleFrom' => 42], ['visibleFrom' => '2031-03-04T10:00:00+24:00'], ['visibleFrom' => '2031-03-04T10:00:00Z', 'visibleUntil' => '2031-03-04T10:00:00Z'], ['visibleFrom' => '2031-03-04T10:00:00Z', 'visibleUntil' => '2031-03-04T09:59:59Z']] as $period) {
            foreach ([false, true] as $block) {
                $change = $block ? ['blocks' => [['type' => 'text', ...$period]]] : $period;
                $response = $this->save($editor, $id, [...$body, ...$change, 'version' => 1]);
                self::assertSame(422, $response->getStatusCode(), $response->getContent(false));
                $field = array_key_last($period);
                $code = count($period) > 1 ? 'not_after_from' : 'invalid';
                self::assertContains(['field' => ($block ? 'blocks.0.' : '') . $field, 'code' => $code], $response->toArray(false)['violations']);
                self::assertStringNotContainsString('PRIVATE-CANARY', $response->getContent(false));
                self::assertSame($before, $editor->request('GET', '/api/admin/blog/posts/' . $id)->toArray());
            }
        }
    }

    public function testStatusSortFiltersAndDashboardAgreeOnAllFourStates(): void
    {
        [$editor] = $this->editor();
        $periods = [
            'expired'   => ['visibleUntil' => '2031-03-04T10:00:00Z'],
            'published' => [],
            'scheduled' => ['visibleFrom' => '2031-03-04T10:00:01Z'],
            'draft'     => ['status' => 'draft', 'visibleUntil' => '2000-01-01T00:00:00Z'],
        ];

        foreach ($periods as $state => $period) {
            $body = [...$this->body('post'), ...$period];
            $body['translations'] = [['locale' => 'en', 'title' => $state, 'slug' => $state, 'excerpt' => '', 'bodyMarkdown' => 'Body']];
            self::assertSame(201, $this->save($editor, null, $body)->getStatusCode());
        }
        $items = $editor->request('GET', '/api/admin/content?sort=status&direction=asc')->toArray()['items'];
        self::assertSame(['draft', 'scheduled', 'published', 'expired'], array_column($items, 'publicationState'));

        foreach (array_keys($periods) as $state) {
            $items = $editor->request('GET', '/api/admin/blog/posts?status=' . $state)->toArray()['items'];
            self::assertSame([$state], array_column($items, 'publicationState'));
        }
        $summary = $editor->request('GET', '/api/admin/content-summary')->toArray()['posts'];

        foreach (array_keys($periods) as $state) {
            self::assertSame(1, $summary[$state]);
        }
    }

    /** @return array{Client, MutableClock} */
    private function editor(): array
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json', 'Origin' => 'http://localhost']]);
        $client->disableReboot();
        $clock = new MutableClock(new FixedClock()->now()->format(DATE_ATOM));
        self::getContainer()->set(Clock::class, $clock);
        self::getContainer()->get(SettingsSeeder::class)->seed();
        self::getContainer()->get(\App\Core\Site\Infrastructure\Persistence\NavigationSeeder::class)->seed();
        self::signInAs($client, self::staff('visibility@example.org'));

        return [$client, $clock];
    }

    /** @return array<string, mixed> */
    private function body(string $kind): array
    {
        return ['kind' => $kind, 'status' => 'published', 'publishedAt' => '2030-01-01T00:00:00Z', 'translations' => array_map(static fn (string $locale): array => ['locale' => $locale, 'title' => 'Period', 'slug' => 'period-canary', 'excerpt' => 'Teaser', 'bodyMarkdown' => 'Body'], ['de', 'en'])];
    }

    private function manage(Client $client, string $id): void
    {
        foreach (['de', 'en'] as $locale) {
            $response = $client->request('POST', '/api/admin/content/' . $id . '/languages/' . $locale . '/state', ['json' => ['to' => 'published']]);
            self::assertSame(200, $response->getStatusCode(), $response->getContent(false));
        }
    }

    /** @param array<string, mixed> $body */
    private function save(Client $client, ?string $id, array $body): ResponseInterface
    {
        return $client->request(null === $id ? 'POST' : 'PUT', '/api/admin/blog/posts' . (null === $id ? '' : '/' . $id), ['json' => $body]);
    }

    /** @param array<string, string> $headers */
    private function get(string $path, array $headers = []): ResponseInterface
    {
        $browser = new KernelBrowser(self::$kernel ?? throw new \LogicException('The test kernel must be booted.'));
        $browser->disableReboot();

        return new Client($browser, ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']])->request('GET', $path, ['headers' => $headers]);
    }

    private function noPeriodLeak(ResponseInterface $response): void
    {
        foreach (['visibleFrom', 'visibleUntil', '2031-03-04T10:00:01', '2031-03-04T10:00:03'] as $canary) {
            self::assertStringNotContainsString($canary, $response->getContent(false));
        }
    }
}
