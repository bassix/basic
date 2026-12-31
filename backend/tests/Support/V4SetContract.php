<?php

declare(strict_types=1);

namespace App\Tests\Support;

use ApiPlatform\Symfony\Bundle\Test\Client;

use App\Core\Blog\Application\BlogRepository;
use App\Core\Blog\Domain\Term;
use App\Core\Content\Application\Blocks\BlockStore;
use App\Core\Content\Application\PagePublication;
use App\Core\Content\Application\TrustedPageWriter;
use App\Core\Content\Domain\Block;
use App\Core\Fixtures\DemoSet;
use App\Core\Fixtures\FixtureSafety;
use App\Core\Fixtures\SetDemo;
use App\Core\Fixtures\V4SetDemo;
use App\Core\Media\Domain\MediaAsset;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Presentation\Console\SeedCommand;
use App\Core\Site\Application\NavigationStore;
use App\Core\Site\Application\ReadNavigation;
use Doctrine\DBAL\ArrayParameterType;
use Doctrine\DBAL\Connection;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\Console\Tester\CommandTester;
use Symfony\Component\Filesystem\Filesystem;
use Symfony\Component\HttpKernel\KernelInterface;

trait V4SetContract
{
    use StaffAccounts;
    #[\Override] protected static ?bool $alwaysBootKernel = true;
    private string $directory = '';

    protected function tearDown(): void
    {
        $storage = WorkerStorage::media();

        foreach (self::getContainer()->get(EntityManagerInterface::class)->getRepository(MediaAsset::class)->findAll() as $asset) {
            new Filesystem()->remove([$storage . '/private/' . $asset->id, $storage . '/public/' . $asset->id]);
        }
        new Filesystem()->remove($this->directory);

        if ($this->projectShape()) {
            unset($_SERVER['APP_LOCALES']);
        }
        self::getContainer()->get(EntityManagerInterface::class)->clear();
        parent::tearDown();
        self::getClient(null);
        new \ReflectionMethod(\ApiPlatform\Symfony\Bundle\Test\ApiTestCase::class, 'getHttpClient')->invoke(null, null);
        // Release the test kernel's service cycles before the rest of the one-process suite.
        gc_collect_cycles();
        gc_mem_caches();
    }

    public function testSetReadsReloadOverwriteAndPreflight(): void
    {
        $started = microtime(true);

        if ($this->projectShape()) {
            $_SERVER['APP_LOCALES'] = '["de","en","fr","it","nl"]';
        }
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();
        $c = self::getContainer();
        $clock = new MutableClock();
        $c->set(Clock::class, $clock);
        $seed = new CommandTester($c->get(SeedCommand::class));
        self::assertSame(0, $seed->execute([]));
        $seed->execute([]);
        self::assertContains(Term::DEFAULT_ID, array_column($c->get(BlogRepository::class)->terms(), 'id'));
        $actor = self::staff('v4-loader@example.invalid');
        self::signInAs($client, $actor);
        self::assertSame(200, $client->request('GET', '/api/pages/en')->getStatusCode());
        self::assertSame('/en', $client->request('GET', '/api/site')->toArray()['home']['paths']['en']);
        self::assertSame(200, $client->request('GET', '/api/pages/en/blog')->getStatusCode());
        self::assertContains('contact', array_column($c->get(ReadNavigation::class)->publicView()['items'], 'path'));
        $this->writeSet();
        $set = DemoSet::read($this->directory, 'mini');
        $loader = $c->get(V4SetDemo::class);
        $load = fn (bool $overwrite): string => $c->get(SetDemo::class)->loadSet($set, $overwrite);
        self::assertSame('loaded', $load(false));

        if (!$this->projectShape()) {
            foreach (['en', 'de'] as $locale) {
                $listing = $client->request('GET', '/api/pages/' . $locale . '/news')->toArray();
                self::assertSame('Latest news ' . $locale, $listing['excerpt']);
                self::assertSame('News eyebrow ' . $locale, $listing['eyebrow']);
                $post = $client->request('GET', '/api/pages/' . $locale . '/news/long-post-two')->toArray();
                self::assertSame('Coast ' . $locale, $post['teaserCaption']);
                self::assertSame('2020-01-02T00:00:00+00:00', $post['publishedAt']);
                self::assertSame('text', $post['contents'][0]['blocks'][0]['type']);
                self::assertStringContainsString('Structured post ' . $locale, json_encode($post['contents'], JSON_THROW_ON_ERROR));
            }
        }
        self::assertSame('unchanged', $load(false));
        $db = $c->get(Connection::class);
        $blockIds = $db->fetchAllAssociative('SELECT content_id,block_id FROM content_block ORDER BY content_id,position');
        $contentIds = array_values(array_unique(array_column($blockIds, 'content_id')));

        foreach ($db->fetchFirstColumn('SELECT id FROM fixture_load') as $receipt) {
            self::assertLessThanOrEqual(64, strlen((string) $receipt));
        }
        self::assertSame('Mara Feld', $db->fetchOne('SELECT name FROM contact_request WHERE id = ?', [$set->uuid('contact', 'new')]));
        self::assertSame('Demo: Studio ideas', $db->fetchOne('SELECT name FROM newsletter_campaign WHERE id = ?', [$set->uuid('campaign', 'draft')]));
        $db->update('contact_request', ['name' => 'Operator edit'], ['id' => $set->uuid('contact', 'new')]);
        $db->update('newsletter_campaign', ['name' => 'Operator edit'], ['id' => $set->uuid('campaign', 'draft')]);
        self::assertSame('Set Company GmbH', $client->request('GET', '/api/operator')->toArray()['legalName'], 'Like v3, the first load replaces the untouched seeded operator.');
        $lists = $client->request('GET', '/api/admin/newsletter/lists')->toArray();
        $list = array_find($lists['lists'], static fn (array $row): bool => 'news' === $row['key']);
        self::assertIsArray($list);
        $changedList = $client->request('PUT', '/api/admin/newsletter/lists/' . $list['id'], ['headers' => ['Origin' => 'http://localhost'], 'json' => ['key' => $list['key'], 'names' => ['en' => 'Operator news'], 'public' => false]]);
        self::assertSame(200, $changedList->getStatusCode(), $changedList->getContent(false));
        $lists = $client->request('GET', '/api/admin/newsletter/lists')->toArray();
        $languages = $this->projectShape() ? ['de', 'en', 'fr', 'it', 'nl'] : ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'];
        $reads = [];

        foreach ($languages as $locale) {
            if (!$this->projectShape()) {
                $listing = $client->request('GET', '/api/pages/' . $locale . '/news')->toArray();
                self::assertSame('News SEO ' . $locale, $listing['seo']['title']);
                self::assertSame('News description ' . $locale, $listing['seo']['description']);
            }
            $path = $this->childPath();
            $response = $client->request('GET', '/api/pages/' . $locale . '/' . $path);
            self::assertSame(200, $response->getStatusCode(), $response->getContent(false));
            $body = $response->toArray();
            self::assertSame('Child ' . $locale, $body['title']);
            self::assertStringContainsString('Needleword', json_encode($body, JSON_THROW_ON_ERROR));
            self::assertIsArray($body['teaserMedia']);
            self::assertStringNotContainsString('{{media:', json_encode($body, JSON_THROW_ON_ERROR));
            $reads[$locale] = $body;

            if (!$this->projectShape()) {
                self::assertSame('/' . $locale, $client->request('GET', '/api/pages/' . $locale . '/studio/parent')->toArray()['redirectTo']);
            }
        }
        $kernel = self::$kernel;
        self::assertInstanceOf(ContentV4Kernel::class, $kernel);
        $counter = $kernel->queryCounter();
        $reader = $c->get(ReadNavigation::class);
        $counter->queries = 0;
        $reader->publicView();
        self::assertSame(2, $counter->queries, 'Builtin home precedence retains the two-query navigation budget.');
        $nav = $client->request('GET', '/api/navigation')->toArray();
        self::assertSame([], $loader->notices(), 'A second menu placement links to its page and is no omission.');

        if ($this->projectShape()) {
            self::assertSame([], $nav['footer']);
            self::assertSame(404, $client->request('GET', '/api/pages/es/parent/child')->getStatusCode());
            self::assertSame('Own home', $nav['items'][0]['labels']['en']);
            self::assertSame('', $nav['items'][0]['path']);
            self::assertArrayNotHasKey('en', $client->request('GET', '/api/site')->toArray()['home']['paths']);
            $sitemap = $client->request('GET', '/api/sitemap')->toArray()['items'];
            self::assertContains('/en', array_column($sitemap, 'path'));
            self::assertCount(5, array_find($sitemap, static fn (array $entry): bool => '/en' === $entry['path'])['alternates']);
        }
        self::assertStringContainsString('/en/' . $this->childPath(), json_encode($nav, JSON_THROW_ON_ERROR|JSON_UNESCAPED_SLASHES));
        self::assertStringNotContainsString('/en/blog', json_encode($nav, JSON_THROW_ON_ERROR|JSON_UNESCAPED_SLASHES));
        self::assertSame(404, $client->request('GET', '/api/pages/en/blog')->getStatusCode());
        self::assertSame($this->projectShape() ? 404 : 200, $client->request('GET', '/api/pages/en')->getStatusCode());

        if (!$this->projectShape()) {
            self::assertSame('/en/' . $this->childPath(), $nav['footer'][0]['paths']['en']);
            self::assertCount(0, array_filter($nav['items'], static fn (array $entry): bool => 'Builtin home' === ($entry['labels']['en'] ?? '')));
            self::assertSame('/en', $client->request('GET', '/api/site')->toArray()['home']['paths']['en']);
            self::assertCount(1, array_filter($client->request('GET', '/api/sitemap')->toArray()['items'], static fn (array $entry): bool => '/en' === $entry['path']));
            self::assertSame(404, $client->request('GET', '/api/pages/en/draft')->getStatusCode());
            self::assertSame(1, $client->request('GET', '/api/admin/pages?search=Draft')->toArray()['total']);
            $homeId = $client->request('GET', '/api/pages/en')->toArray()['id'];
            self::assertSame('Page eyebrow en', $client->request('GET', '/api/pages/en')->toArray()['eyebrow']);
            $home = $client->request('GET', '/api/admin/pages/' . $homeId)->toArray();
            self::assertTrue($home['home']);
            self::assertSame('/en', array_find($home['translations'], static fn (array $row): bool => 'en' === $row['locale'])['path']);
            $translations = array_map(static function (array $row): array {
                unset($row['path'], $row['parentPath'], $row['formerPaths']);

                return $row;
            }, $home['translations']);
            $saved = $client->request('PUT', '/api/admin/pages/' . $homeId, ['headers' => ['Origin' => 'http://localhost'], 'json' => ['version' => $home['version'], 'translations' => $translations, 'contents' => array_map(static fn (array $row): array => ['contentId' => $row['contentId']], $home['contents']), 'publishedAt' => $home['publishedAt'], 'teaserMediaId' => $home['teaserMediaId'], 'visibleFrom' => $home['visibleFrom'], 'visibleUntil' => $home['visibleUntil']]]);
            self::assertSame(200, $saved->getStatusCode(), $saved->getContent(false));
            self::assertSame('Page eyebrow en', $client->request('GET', '/api/pages/en')->toArray()['eyebrow']);
        }
        $pages = $client->request('GET', '/api/admin/pages?search=Needleword')->toArray();
        $contents = $client->request('GET', '/api/admin/contents?search=Needleword')->toArray();
        self::assertSame(1, $pages['total']);
        self::assertSame(1, $contents['total']);
        $client->getKernelBrowser()->catchExceptions(false);
        $entry = ['root' => 'nav:main'];

        if (!$this->projectShape()) {
            $group = array_find($c->get(NavigationStore::class)->entries(), static fn ($entry): bool => 'group' === $entry->targetType);
            self::assertNotNull($group);
            $entry['parentId'] = $group->id;
        }
        $manual = $client->request('POST', '/api/admin/pages', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['type' => 'page', 'entry' => $entry, 'translations' => [['locale' => 'en', 'title' => 'Foreign page', 'slug' => 'foreign', 'slugAutomatic' => false]], 'contents' => [['new' => ['type' => 'section', 'name' => 'Operator section', 'blocks' => [['type' => 'text', 'translations' => ['en' => ['body' => 'Operator body']]]]]]]]]);
        self::assertSame(201, $manual->getStatusCode(), $manual->getContent(false));
        $client->getKernelBrowser()->catchExceptions(true);
        $manualId = $manual->toArray()['id'];
        $content = $client->request('GET', '/api/admin/contents/' . $contents['items'][0]['id'])->toArray();
        $this->assertForeignPublicationSurvivesOverwrite($client, $manualId, $content['id'], $load);
        $c->get(TrustedPageWriter::class)->language($manualId, 'en');
        $manualPath = $this->projectShape() ? 'foreign' : 'studio/foreign';
        $manualEntry = $client->request('GET', '/api/admin/pages/' . $manualId)->toArray()['entryId'];
        $manualParent = $db->fetchOne('SELECT parent_id FROM tree_node WHERE id = ?', [$manualEntry]);
        $foreignPost = null;
        $foreignListingEntry = null;

        if (!$this->projectShape()) {
            $listingId = $client->request('GET', '/api/pages/en/news')->toArray()['id'];
            $listing = $client->request('GET', '/api/admin/pages/' . $listingId)->toArray();
            $foreignListingEntry = $listing['entryId'];
            $response = $client->request('POST', '/api/admin/pages', ['headers' => ['Origin' => 'http://localhost'], 'json' => [
                'type'         => 'post', 'publishedAt' => '2020-01-01T00:00:00Z', 'entry' => ['root' => 'nav:main', 'parentId' => $listing['entryId']],
                'translations' => [['locale' => 'en', 'title' => 'Foreign post', 'slug' => 'foreign-post', 'slugAutomatic' => false]],
                'contents'     => [['new' => ['type' => 'section', 'name' => 'Foreign text', 'blocks' => [['type' => 'text', 'translations' => ['en' => ['body' => 'Handmade post']]]]]]],
            ]]);
            self::assertSame(201, $response->getStatusCode(), $response->getContent(false));
            $foreignPost = $response->toArray();
            $c->get(TrustedPageWriter::class)->language($foreignPost['id'], 'en');
        }

        if ($this->projectShape()) {
            self::assertSame('wide', $content['blocks'][0]['shared']['variant']);
        }
        $blocks = $content['blocks'];
        $field = $this->projectShape() ? 'heading' : 'body';
        $blocks[0]['translations']['en'][$field] = 'Operator edit';
        $pageId = $reads['en']['id'];
        $page = $client->request('GET', '/api/admin/pages/' . $pageId)->toArray();
        $translations = array_map(static function (array $row): array {
            unset($row['path'], $row['parentPath'], $row['formerPaths']);

            if ('en' === $row['locale']) {
                $row['title'] = 'Operator page edit';
            }

            return $row;
        }, $page['translations']);
        $save = $client->request('PUT', '/api/admin/pages/' . $pageId, [
            'headers' => ['Origin' => 'http://localhost'],
            'json'    => [
                'version'      => $page['version'],
                'translations' => $translations,
                'contents'     => [[
                    'contentId' => $content['id'],
                    'version'   => $content['version'],
                    'name'      => $content['name'],
                    'blocks'    => $blocks,
                ]],
                'publishedAt'   => $page['publishedAt'],
                'teaserMediaId' => $page['teaserMediaId'],
                'visibleFrom'   => $page['visibleFrom'],
                'visibleUntil'  => $page['visibleUntil'],
            ],
        ]);
        self::assertSame(200, $save->getStatusCode(), $save->getContent(false));
        $check = $client->request('GET', '/api/admin/pages/' . $pageId . '/publication-check?locale=en')->toArray();
        $states = $client->request('GET', '/api/admin/pages/' . $pageId . '/languages')->toArray()['languages'];
        $state = array_find($states, static fn (array $row): bool => 'en' === $row['locale']);
        self::assertIsArray($state);
        $publish = $client->request('POST', '/api/admin/pages/' . $pageId . '/languages/en/state', [
            'headers' => ['Origin' => 'http://localhost'],
            'json'    => ['to' => 'published', 'revision' => $state['version'], 'checkRevision' => $check['checkRevisions']['en']],
        ]);
        self::assertSame(200, $publish->getStatusCode(), $publish->getContent(false));
        $edited = $client->request('GET', '/api/pages/en/' . $this->childPath())->toArray();
        self::assertSame('Operator page edit', $edited['title']);
        self::assertStringContainsString('Operator edit', json_encode($edited['contents'], JSON_THROW_ON_ERROR));
        self::assertSame('replaced', $load(true));

        if (!$this->projectShape()) {
            foreach (['en', 'de'] as $locale) {
                self::assertSame('Page eyebrow ' . $locale, $client->request('GET', '/api/pages/' . $locale)->toArray()['eyebrow']);
            }
        }
        self::assertSame($manualParent, $db->fetchOne('SELECT parent_id FROM tree_node WHERE id = ?', [$manualEntry]));

        if (is_string($manualParent)) {
            self::assertSame($manualEntry, array_last($db->fetchFirstColumn('SELECT id FROM tree_node WHERE parent_id = ? ORDER BY lft', [$manualParent])));
        }
        self::assertSame(200, $client->request('GET', '/api/pages/en/' . $manualPath)->getStatusCode());

        if (is_array($foreignPost)) {
            self::assertSame($foreignListingEntry, $db->fetchOne('SELECT parent_id FROM tree_node WHERE id = ?', [$foreignPost['entryId']]));
            self::assertSame(200, $client->request('GET', '/api/pages/en/news/foreign-post')->getStatusCode());
        }

        self::assertSame($blockIds, $db->fetchAllAssociative('SELECT content_id,block_id FROM content_block WHERE content_id IN (?) ORDER BY content_id,position', [$contentIds], [ArrayParameterType::STRING]));
        self::assertSame('Mara Feld', $db->fetchOne('SELECT name FROM contact_request WHERE id = ?', [$set->uuid('contact', 'new')]));
        self::assertSame('Demo: Studio ideas', $db->fetchOne('SELECT name FROM newsletter_campaign WHERE id = ?', [$set->uuid('campaign', 'draft')]));
        self::assertSame($lists, $client->request('GET', '/api/admin/newsletter/lists')->toArray());
        self::assertSame('Set Company GmbH', $client->request('GET', '/api/operator')->toArray()['legalName']);
        self::assertSame('Foreign page', $client->request('GET', '/api/admin/pages/' . $manualId)->toArray()['translations'][0]['title']);

        foreach ($reads as $locale => $expected) {
            $path = $this->childPath();
            $body = $client->request('GET', '/api/pages/' . $locale . '/' . $path)->toArray();
            self::assertSame(array_column($expected['contents'][0]['blocks'], 'id'), array_column($body['contents'][0]['blocks'], 'id'));
            self::assertSame($expected, $body);
            self::assertStringContainsString('Needleword', json_encode($body, JSON_THROW_ON_ERROR));
        }

        if (!$this->projectShape()) {
            self::assertSame(['Long-post', 'Long-post-two', 'Foreign post'], array_column($client->request('GET', '/api/pages/en/news')->toArray()['children'], 'title'));
            $long = $client->request('GET', '/api/pages/en/news/long-post')->toArray();
            self::assertCount(2, $long['contents'][0]['blocks']);
            $stored = $c->get(BlockStore::class)->find($long['contents'][0]['id']);
            self::assertSame($set->texts['long-post']['en']['body'], implode('', array_map(static fn (Block $block): string => (string) $block->texts['en']['body'], $stored)));
            self::assertStringContainsString('Paragraph one', json_encode($long, JSON_THROW_ON_ERROR));
            self::assertStringContainsString('Paragraph two', json_encode($long, JSON_THROW_ON_ERROR));
            self::assertSame(404, $client->request('GET', '/api/pages/en/news/future-post')->getStatusCode());
            $clock->advance(86400);
            self::assertSame(7, $c->get(PagePublication::class)->promoteDue());
            self::assertSame(200, $client->request('GET', '/api/pages/en/news/future-post')->getStatusCode());
            self::signInAs($client, $actor);
        }
        $counts = $c->get(FixtureSafety::class)->inspect()['counts'];
        self::assertArrayHasKey('page', $counts);
        self::assertArrayHasKey('content', $counts);
        self::assertSame(0, $counts['blog_post']);
        self::assertSame(0, $counts['managed_page']);

        if ($this->projectShape()) {
            $blockFile = $this->directory . '/mini/content/child.blocks.json';
            $originalBlocks = (string) file_get_contents($blockFile);
            file_put_contents($blockFile, str_replace('{{media:photo}}', '00000000-0000-4000-8000-000000000000', $originalBlocks));
            $before = $client->request('GET', '/api/admin/pages')->toArray();
            $this->refused(fn (): string => $c->get(SetDemo::class)->loadSet(DemoSet::read($this->directory, 'mini'), true), 'reserved');
            self::assertSame($before, $client->request('GET', '/api/admin/pages')->toArray());
            file_put_contents($blockFile, $originalBlocks);
        }
        // A replacement interrupted after destructive steps must not answer 'unchanged' on retry.
        $this->refused(fn (): string => $loader->load(
            $set,
            true,
            /** @param array<string,string> $images
             * @param array<string,string> $pageIds
             *
             * @return list<Block> */
            function (DemoSet $input, string $key, string $id, array $images, \DateTimeImmutable $now, array $pageIds, bool $preflight) use ($c): array {
                if (!$preflight && 'child' === $key) {
                    throw new \RuntimeException('Injected block-write failure.');
                }

                return $c->get(SetDemo::class)->blocksForModel($input, $key, $id, $images, $now, $pageIds, $preflight);
            },
            static function (bool $remove): void {},
        ), 'Injected');
        $this->refused(fn (): string => $load(false), 'unfinished');
        self::assertSame('replaced', $load(true));
        self::assertSame($blockIds, $db->fetchAllAssociative('SELECT content_id,block_id FROM content_block WHERE content_id IN (?) ORDER BY content_id,position', [$contentIds], [ArrayParameterType::STRING]));
        self::assertSame($reads['en'], $client->request('GET', '/api/pages/en/' . $this->childPath())->toArray());
        self::assertSame('Foreign page', $client->request('GET', '/api/admin/pages/' . $manualId)->toArray()['translations'][0]['title']);

        if (!$this->projectShape()) {
            $handler = $c->get('monolog.handler.main');
            self::assertInstanceOf(\Monolog\Handler\TestHandler::class, $handler);
            $states = ['long-post' => 'published', 'future-post' => 'scheduled'];

            foreach (array_keys($states) as $slug) {
                $file = $this->directory . '/mini/content/' . $slug . '.de.md';
                unlink($file);
            }
            $handler->clear();
            self::assertSame('replaced', $c->get(SetDemo::class)->loadSet(DemoSet::read($this->directory, 'mini'), true));
            $events = [];

            foreach ($handler->getRecords() as $record) {
                if ('security' === $record->channel && 'content_language_state' === ($record->context['event'] ?? null) && 'absent' === $record->context['to']) {
                    $events[] = $record->context;
                }
            }
            self::assertCount(2, $events);

            foreach ($states as $slug => $state) {
                $id = $db->fetchOne('SELECT page_id FROM page_translation WHERE locale = ? AND slug = ?', ['en', $slug]);
                self::assertContains([
                    'event'     => 'content_language_state', 'result' => 'success', 'actorId' => 'content-set',
                    'contentId' => $id, 'locale' => 'de', 'from' => $state, 'to' => 'absent',
                ], $events);
                self::assertSame('absent', $db->fetchOne('SELECT state FROM page_language_state WHERE page_id = ? AND locale = ?', [$id, 'de']));
            }
        }

        $file = $this->directory . '/mini/set.json';
        $manifest = json_decode((string) file_get_contents($file), true, 32, JSON_THROW_ON_ERROR);
        $manifest['home'] = null;

        if (!$this->projectShape()) {
            $manifest['header'][0]['labels']['en'] = 'Foreign';
        }
        file_put_contents($file, json_encode($manifest, JSON_THROW_ON_ERROR));
        $textFile = $this->directory . '/mini/content/parent.en.md';
        file_put_contents($textFile, str_replace('"slug":"parent"', '"slug":"foreign"', (string) file_get_contents($textFile)));
        $before = $client->request('GET', '/api/admin/pages')->toArray();

        $this->refused(fn (): string => $c->get(SetDemo::class)->loadSet(DemoSet::read($this->directory, 'mini'), true), 'address');
        self::assertSame($before, $client->request('GET', '/api/admin/pages')->toArray());
        fwrite(STDOUT, sprintf("\n%s: %.3fs\n", static::class, microtime(true) - $started));
    }

    protected function projectShape(): bool
    {
        return false;
    }

    /** @param array<array-key, mixed> $options */
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new ContentV4Kernel('test', true);
    }

    /** @param callable(bool):string $load */
    private function assertForeignPublicationSurvivesOverwrite(Client $client, string $manualId, string $contentId, callable $load): void
    {
        $page = $client->request('GET', '/api/admin/pages/' . $manualId)->toArray();
        $own = array_map(static fn (array $row): array => ['contentId' => $row['contentId']], $page['contents']);
        $english = array_find($page['translations'], static fn (array $row): bool => 'en' === $row['locale']);
        self::assertIsArray($english);
        $path = (string) $english['path'];
        $save = /** @param list<array{contentId:mixed}> $attachments */
            function (array $attachments) use ($client, $manualId): void {
                $current = $client->request('GET', '/api/admin/pages/' . $manualId)->toArray();
                $translations = array_map(static function (array $row): array {
                    unset($row['path'], $row['parentPath'], $row['formerPaths']);

                    return $row;
                }, $current['translations']);
                $response = $client->request('PUT', '/api/admin/pages/' . $manualId, [
                    'headers' => ['Origin' => 'http://localhost'],
                    'json'    => ['version' => $current['version'], 'translations' => $translations, 'contents' => $attachments],
                ]);
                self::assertSame(200, $response->getStatusCode(), $response->getContent(false));
            };
        $change = static function (string $to) use ($client, $manualId): void {
            $states = $client->request('GET', '/api/admin/pages/' . $manualId . '/languages')->toArray()['languages'];
            $state = array_find($states, static fn (array $row): bool => 'en' === $row['locale']);
            self::assertIsArray($state);
            $body = ['to' => $to, 'revision' => $state['version']];

            if ('published' === $to) {
                $check = $client->request('GET', '/api/admin/pages/' . $manualId . '/publication-check?locale=en')->toArray();
                $body['checkRevision'] = $check['checkRevisions']['en'];
            }
            $response = $client->request('POST', '/api/admin/pages/' . $manualId . '/languages/en/state', [
                'headers' => ['Origin' => 'http://localhost'],
                'json'    => $body,
            ]);
            self::assertSame(200, $response->getStatusCode(), $response->getContent(false));
        };
        $save([...$own, ['contentId' => $contentId]]);
        $change('published');
        $before = $client->request('GET', '/api/pages' . $path)->toArray();
        self::assertCount(2, $before['contents']);
        $save($own);
        self::assertSame($before, $client->request('GET', '/api/pages' . $path)->toArray());
        $this->refused(fn (): string => $load(true), 'foreign page');
        self::assertSame('unchanged', $load(false));
        self::assertSame($before, $client->request('GET', '/api/pages' . $path)->toArray());
        $change('draft');
    }

    /** @param callable():string $work */
    private function refused(callable $work, string $reason): void
    {
        $caught = null;

        try {
            $work();
        } catch (\RuntimeException $error) {
            $caught = $error;
        }
        self::assertInstanceOf(\RuntimeException::class, $caught);
        self::assertStringContainsString($reason, $caught->getMessage());

        if ('unfinished' === $reason) {
            self::assertStringNotContainsString('Fix the cause', $caught->getMessage());
            self::assertSame(1, substr_count($caught->getMessage(), '--overwrite'));
        } elseif ('Injected' === $reason) {
            self::assertSame(1, substr_count($caught->getMessage(), 'Fix the cause'));
        }

    }

    private function writeSet(): void
    {
        $this->directory = __DIR__ . '/../../var/v4-set-' . bin2hex(random_bytes(6));
        mkdir($this->directory . '/mini/content', 0o700, true);
        mkdir($this->directory . '/mini/media');
        $image = imagecreatetruecolor(8, 8);
        self::assertNotFalse($image);
        imagejpeg($image, $this->directory . '/mini/media/photo.jpg');
        $locales = $this->projectShape() ? ['de', 'en', 'fr', 'it', 'nl'] : ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'];

        // The project shape shows the gallery picture in a block: without an alt text an editor's page with that block
        // could not be published (#2598).
        if ($this->projectShape()) {
            $alt = array_combine($locales, array_map(static fn (string $locale): string => 'Photo ' . $locale, $locales));
            file_put_contents($this->directory . '/mini/media/photo.jpg.json', json_encode(['metadata' => ['alt' => $alt]], JSON_THROW_ON_ERROR));
        }
        $contents = [];

        foreach ($this->projectShape() ? ['parent', 'child'] : ['parent', 'child', 'draft'] as $key) {
            $contents[] = ['id' => $key, 'kind' => 'page', 'status' => 'draft' === $key ? 'draft' : 'published', 'daysAgo' => 0, ...('child' === $key ? ['image' => 'photo'] : [])];

            foreach ($locales as $locale) {
                $meta = [
                    'title'   => ucfirst($key) . ' ' . $locale,
                    'slug'    => $key,
                    'excerpt' => '',
                    // The page with the picture describes it: a release needs the alt text (#2598).
                    'imageAlt' => 'child' === $key ? 'Photo ' . $locale : '',
                    'eyebrow'  => 'Page eyebrow ' . $locale,
                ];
                file_put_contents($this->directory . '/mini/content/' . $key . '.' . $locale . '.md', "---\n" . json_encode($meta, JSON_THROW_ON_ERROR) . "\n---\n" . ($this->projectShape() ? '' : ('child' === $key ? 'Needleword ' : 'Introduction ') . $locale));
            }

            if ($this->projectShape()) {
                $raw = [['type' => 'x-set-project', 'shared' => ['variant' => 'wide', 'photo' => '{{media:photo}}'], 'translations' => array_fill_keys($locales, ['heading' => 'child' === $key ? 'Needleword' : 'Parent block'])]];
                file_put_contents($this->directory . '/mini/content/' . $key . '.blocks.json', json_encode($raw, JSON_THROW_ON_ERROR));
            }
        }

        if (!$this->projectShape()) {
            foreach (['long-post' => 2, 'long-post-two' => 3, 'future-post' => -1] as $key => $days) {
                $contents[] = ['id' => $key, 'kind' => 'post', 'status' => 'published', 'daysAgo' => $days, ...('long-post-two' === $key ? ['image' => 'photo'] : [])];

                if ('long-post-two' === $key) {
                    $last = array_key_last($contents);
                    $contents[$last]['publishedAt'] = '2020-01-02';
                    $blocks = [['type' => 'text', 'translations' => []]];

                    foreach ($locales as $locale) {
                        $blocks[0]['translations'][$locale] = ['body' => 'Structured post ' . $locale];
                    }
                    file_put_contents(
                        $this->directory . '/mini/content/' . $key . '.blocks.json',
                        json_encode($blocks, JSON_THROW_ON_ERROR),
                    );
                }

                foreach ($locales as $locale) {
                    $meta = ['title' => ucfirst($key), 'slug' => $key, 'excerpt' => '', 'imageAlt' => '', ...('long-post-two' === $key ? ['imageAlt' => 'Photo ' . $locale, 'teaserCaption' => 'Coast ' . $locale] : [])];
                    $body = 'long-post' === $key ? 'Paragraph one ' . str_repeat('a', 11900) . "\n\n" . 'Paragraph two ' . str_repeat('b', 11900) : 'Scheduled body';
                    file_put_contents($this->directory . '/mini/content/' . $key . '.' . $locale . '.md', "---\n" . json_encode($meta, JSON_THROW_ON_ERROR) . "\n---\n" . $body);
                }
            }
        }
        $child = ['id' => 'child', 'type' => 'page', 'content' => 'child'];

        if (!$this->projectShape()) {
            for ($depth = 0; $depth < 9; ++$depth) {
                $child = ['id' => 'deep-' . $depth, 'type' => 'group', 'labels' => array_fill_keys($locales, str_repeat('section', 17)), 'children' => [$child]];
            }
        }
        $header = $this->projectShape()
            ? [['id' => 'builtin-home', 'type' => 'builtin', 'value' => 'home', 'labels' => array_fill_keys($locales, 'Own home')], ['id' => 'parent', 'type' => 'page', 'content' => 'parent', 'children' => [$child]]]
            : [['id' => 'studio', 'type' => 'group', 'labels' => array_fill_keys($locales, 'Studio'), 'children' => [['id' => 'parent', 'type' => 'page', 'content' => 'parent', 'visible' => false], $child]]];

        if (!$this->projectShape()) {
            $header[] = ['id' => 'builtin-home', 'type' => 'builtin', 'value' => 'home', 'labels' => array_fill_keys($locales, 'Builtin home')];
            $header[] = [
                'id'       => 'news', 'type' => 'listing', 'listing' => 'news',
                'labels'   => array_fill_keys($locales, 'News'),
                'slugs'    => array_fill_keys($locales, 'news'),
                'seoTitle' => array_combine(
                    $locales,
                    array_map(static fn (string $locale): string => 'News SEO ' . $locale, $locales),
                ),
                'metaDescription' => array_combine(
                    $locales,
                    array_map(static fn (string $locale): string => 'News description ' . $locale, $locales),
                ),
                'eyebrow' => array_combine(
                    $locales,
                    array_map(static fn (string $locale): string => 'News eyebrow ' . $locale, $locales),
                ),
                'excerpt' => array_combine($locales, array_map(static fn (string $locale): string => 'Latest news ' . $locale, $locales)),
            ];
        }

        $footer = $this->projectShape() ? [] : [['id' => 'child-footer', 'type' => 'page', 'content' => 'child'], ['id' => 'legal', 'type' => 'builtin', 'value' => 'legal-notice', 'labels' => array_fill_keys($locales, 'Legal notice')]];
        $manifest = [
            'name'       => 'mini',
            'receipt'    => 'project-' . str_repeat('x', 60),
            'home'       => $this->projectShape() ? null : 'parent',
            'hideSeeded' => ['home', 'blog'],
            'contents'   => $contents,
            'header'     => $header,
            'footer'     => $footer,
            'gallery'    => [['id' => 'photo', 'key' => 'og-default']],
            'operator'   => [...SetOperatorFixture::record(), 'legalName' => 'Set Company GmbH'],
        ];
        file_put_contents($this->directory . '/mini/set.json', json_encode($manifest, JSON_THROW_ON_ERROR));
        copy(__DIR__ . '/../../../fixtures/demo/web-agency/activity.json', $this->directory . '/mini/activity.json');
        copy(__DIR__ . '/../../../fixtures/demo/web-agency/campaigns.json', $this->directory . '/mini/campaigns.json');
        file_put_contents($this->directory . '/mini/lists.json', json_encode(['lists' => [['id' => 'news', 'names' => ['en' => 'Set news'], 'public' => true]]], JSON_THROW_ON_ERROR));
    }

    private function childPath(): string
    {
        return $this->projectShape() ? 'parent/child' : 'studio/' . str_repeat(str_repeat('section', 17) . '/', 9) . 'child';
    }
}
