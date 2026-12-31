<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Core\Content\Application\PageAdministration;
use App\Core\Content\Application\PageStructure;
use App\Core\Content\Presentation\Api\PageController;
use App\Core\Identity\Domain\Profile;
use App\Core\Shared\Application\Trees;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Platforms\PostgreSQLPlatform;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\KernelInterface;

/** One publication acceptance contract: deterministic CI checks and an explicit isolated timing run. */
trait PublicationReadContract
{
    use StaffAccounts;
    #[\Override] protected static ?bool $alwaysBootKernel = true;

    protected function tearDown(): void
    {
        parent::tearDown();
        self::getClient(null);
        new \ReflectionMethod(\ApiPlatform\Symfony\Bundle\Test\ApiTestCase::class, 'getHttpClient')->invoke(null, null);
        gc_collect_cycles();
        gc_mem_caches();
    }

    /** @param array{pageId:string,contentId:string,otherId:string,path:string,database:string}|null $committedFixture */
    protected function assertPublicationReadContract(bool $assertTimings, ?array $committedFixture = null): void
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();
        $container = self::getContainer();
        $db = $container->get(Connection::class);

        $fixture = $this->publicationFixture($db, $committedFixture);
        self::assertSame(3001, (int) $db->fetchOne('SELECT COUNT(*) FROM page'));
        self::assertSame(3, (int) $db->fetchOne("SELECT COUNT(*) FROM tree_key WHERE tree_key IN ('nav:main','nav:footer','test:n3-volume')"));
        self::assertSame(5, (int) $db->fetchOne('SELECT MAX(depth) FROM tree_node'));
        $kernel = self::$kernel;
        self::assertInstanceOf(ContentV4Kernel::class, $kernel);
        $counter = $kernel->queryCounter();
        // The existing volume is loaded once; only root addresses and home route entries may be read here.
        $container->get(\App\Core\Site\Infrastructure\Persistence\SettingsSeeder::class)->seed();
        $container->get(\Doctrine\ORM\EntityManagerInterface::class)->clear();
        $counter->queries = 0;
        $counter->beginCapture();
        $container->get(\App\Core\Site\Application\GetSite::class)();
        $siteReaderQueries = $counter->queries;
        $readerStatements = $counter->endCapture();
        $moduleStateReads = static fn (array $statement): bool => 'SELECT module_id, active, fragment_confirmed FROM module_state' === $statement['sql'];
        self::assertCount(0, array_filter($readerStatements, $moduleStateReads));
        self::assertSame(3, $siteReaderQueries, 'One settings read and two bounded home projections.');
        $container->get(\Doctrine\ORM\EntityManagerInterface::class)->clear();
        $counter->queries = 0;
        $counter->beginCapture();
        $site = $client->request('GET', '/api/site');
        self::assertSame(200, $site->getStatusCode());
        $siteQueries = $counter->queries;
        $siteStatements = $counter->endCapture();
        fwrite(STDOUT, "\nN6_SITE_QUERIES " . json_encode(['reader' => $siteReaderQueries, 'endpoint' => $siteQueries], JSON_THROW_ON_ERROR) . "\n");
        self::assertSame(5, $siteQueries, 'Site reader, the address of the Blog listing and one read of every module state, however many modules a build-out adds.');
        self::assertCount(1, array_filter($siteStatements, $moduleStateReads));
        self::assertCount(1, array_filter($siteStatements, static fn (array $statement): bool => str_contains($statement['sql'], "r.path = ''")));
        self::assertCount(1, array_filter($siteStatements, static fn (array $statement): bool => str_contains($statement['sql'], "p.listing_type = 'blog'")));
        self::assertCount(1, array_filter($siteStatements, static fn (array $statement): bool => ['page', '', 'home'] === array_values($statement['params'])));

        $controller = $container->get(PageController::class);

        $metrics = ['page' => $this->metric(), 'page-above-listing' => $this->metric(), 'group' => $this->metric(), 'listing' => $this->metric(), 'topic' => $this->metric(), 'navigation-two-roots' => $this->metric(), 'navigation-main' => $this->metric(), 'navigation-footer' => $this->metric()];

        $budgets = ['page' => [$fixture['path'], 10, 100], 'page-above-listing' => ['', 10, 100], 'group' => ['performance-group', 12, 150], 'listing' => ['performance-listing', 12, 150], 'topic' => ['performance-listing/tag/volume-topic', 12, 150]];

        foreach ($budgets as $kind => [$path]) {
            $warm = $controller(Request::create('/api/pages/en/' . $path), 'en', $path);

            if ('page' === $kind) {
                $payload = json_decode((string) $warm->getContent(), true, 32, JSON_THROW_ON_ERROR);
                self::assertCount(6, $payload['contents']);

                foreach ($payload['contents'] as $content) {
                    self::assertCount(10, $content['blocks']);
                }
                self::assertSame('/en/performance-1999', $payload['contents'][0]['blocks'][0]['fields']['target']['href']);
                self::assertStringNotContainsString('PRIVATE-PERFORMANCE-CONTENT', (string) $warm->getContent());
            }

            if (in_array($kind, ['listing', 'topic'], true)) {
                $payload = json_decode((string) $warm->getContent(), true, 32, JSON_THROW_ON_ERROR);
                self::assertCount(20, $payload['children']);
                self::assertSame(1000, $payload['total']);
                self::assertSame(50, $payload['pages']);
                self::assertSame(1000, $payload['topics'][0]['count']);
                self::assertCount(7, $payload['seo']['alternates']);
            }

            if ('page-above-listing' === $kind) {
                $payload = json_decode((string) $warm->getContent(), true, 32, JSON_THROW_ON_ERROR);
                self::assertSame(['/en/performance-listing'], array_column($payload['children'], 'path'));
                self::assertCount(6, $payload['contents']);
            }

            $times = $queries = [];
            $peakQueries = 0;

            for ($i = 0; $i < 20; ++$i) {
                $counter->queries = 0;
                $response = $controller(Request::create('/api/pages/en/' . $path), 'en', $path);
                $queries[] = $counter->queries;
                $peakQueries = max($peakQueries, $counter->queries);
                $timing = $response->headers->get('Server-Timing');
                self::assertIsString($timing);
                $times[] = $this->duration($timing, 'page');
            }
            self::assertCount(20, $queries);
            self::assertNotSame([], $queries);
            sort($times);
            $metrics[$kind] = ['queries' => $peakQueries, 'p95ms' => $times[18]];
        }
        // The 1,000 posts are hidden entries outside the group, and its overview once compared each of its entries with all of them
        // (#2687, MariaDB only: 22 times an ordinary page). A ratio of the same moment holds on a busy machine too.
        $read = static fn (string $path): \Closure => static fn (): mixed => $controller(Request::create('/api/pages/en/' . $path), 'en', $path);
        [$pageMs, $groupMs] = [self::middle(self::sortedMs($read($fixture['path']))), self::middle(self::sortedMs($read('performance-group')))];
        fwrite(STDOUT, "\nGROUP_READ " . json_encode(['pageMs' => $pageMs, 'groupMs' => $groupMs], JSON_THROW_ON_ERROR) . "\n");
        self::assertLessThan(5 * $pageMs, $groupMs);

        $counter->beginCapture();
        $read('performance-listing/tag/volume-topic')();
        $counts = array_values(array_filter($counter->endCapture(), static fn (array $statement): bool => str_contains($statement['sql'], 'WITH archive_counts')));
        self::assertCount(1, $counts);
        // One definition and one consumer. MariaDB can evaluate each reference separately.
        self::assertSame(2, substr_count($counts[0]['sql'], 'archive_counts'));

        // The other 39 listings are outside this subtree. They must add no scope bindings.
        $others = self::furtherListings($db);
        $db->executeStatement("UPDATE page SET type = 'listing', listing_type = 'blog' WHERE id IN (?)", [$others], [\Doctrine\DBAL\ArrayParameterType::STRING]);
        $counter->beginCapture();
        $controller(Request::create('/api/pages/en/performance-listing'), 'en', 'performance-listing');
        $ownerReads = array_values(array_filter($counter->endCapture(), static fn (array $statement): bool => str_contains($statement['sql'], 'WITH RECURSIVE listings')));
        $db->executeStatement("UPDATE page SET type = 'page', listing_type = NULL WHERE id IN (?)", [$others], [\Doctrine\DBAL\ArrayParameterType::STRING]);
        self::assertCount(2, $ownerReads);
        self::assertCount(9, $ownerReads[0]['params']);
        self::assertCount(10, $ownerReads[1]['params']);
        self::assertStringContainsString('n.tree_key = ? AND n.lft > ? AND n.rgt < ?', $ownerReads[1]['sql']);
        self::assertStringContainsString('n.id = a.parent_id', $ownerReads[1]['sql']);
        $navigation = $client->request('GET', '/api/navigation')->toArray();
        $homeEntry = array_find($navigation['main']['items'] ?? $navigation['items'] ?? [], static fn (array $item): bool => in_array('/en', $item['paths'] ?? [], true));
        self::assertNotNull($homeEntry);
        $listingEntry = array_find($homeEntry['children'], static fn (array $item): bool => in_array('/en/performance-listing', $item['paths'] ?? [], true));
        self::assertNotNull($listingEntry);
        self::assertSame([], $listingEntry['children']);
        self::assertSame('Listing fixture', $listingEntry['labels']['en']);
        self::assertSame('Listing fixture 0', $listingEntry['labels']['de']);
        $times = $queries = [];
        $peakQueries = 0;

        /** @var array{main:list<float>,footer:list<float>} $rootTimes */
        $rootTimes = ['main' => [], 'footer' => []];

        for ($i = 0; $i < 20; ++$i) {
            $counter->queries = 0;
            $response = $client->request('GET', '/api/navigation');
            self::assertSame(200, $response->getStatusCode());
            $queries[] = $counter->queries;
            $peakQueries = max($peakQueries, $counter->queries);
            $timing = $response->getHeaders()['server-timing'][0] ?? '';
            $times[] = $this->duration($timing, 'navigation');

            foreach (['main', 'footer'] as $rootName) {
                $rootTimes[$rootName][] = $this->duration($timing, 'navigation-' . $rootName);
            }
        }
        self::assertCount(20, $queries);
        self::assertNotSame([], $queries);
        sort($times);
        $metrics['navigation-two-roots'] = ['queries' => $peakQueries, 'p95ms' => $times[18]];

        foreach ($rootTimes as $rootName => $durations) {
            sort($durations);
            $metrics['navigation-' . $rootName] = ['queries' => 0, 'p95ms' => $durations[18]];
        }

        // The per-root query budget is checked separately from the endpoint's two roots.
        foreach (['nav:main' => 1006, 'nav:footer' => 500] as $root => $owners) {
            $counter->queries = 0;
            $scoped = $container->get(PageStructure::class)->navigation($root);
            $metrics['navigation-' . substr($root, 4)]['queries'] = $counter->queries;
            // Only the listing lacks translated menu labels.
            self::assertCount('nav:main' === $root ? 1 : 0, $scoped['titles'] ?? []);
            self::assertCount($owners, $scoped['rows']);
            self::assertCount($owners, $scoped['paths']);
            self::assertSame($owners * 7, array_sum(array_map(count(...), $scoped['paths'])));
            self::assertArrayNotHasKey($fixture['otherId'], $scoped['paths']);
            self::assertSame([], array_values(array_diff(array_keys($scoped['paths']), array_column($scoped['rows'], 'id'))));
        }
        // Report every read even when an earlier query or wall-clock bound is missed.
        fwrite(STDOUT, "\nN3_READ_METRICS " . json_encode($metrics, JSON_THROW_ON_ERROR) . "\n");

        // A complete set of menu labels cannot stand in for a valid snapshot in the requested language.
        $state = ['page_id' => $fixture['pageId'], 'locale' => 'en'];
        $snapshots = $db->fetchAllKeyValue('SELECT locale,published_snapshot_id FROM page_language_state WHERE page_id = ?', [$fixture['pageId']], [\Doctrine\DBAL\Types\Types::STRING]);
        $db->update('page_language_state', ['published_snapshot_id' => $snapshots['de']], $state);
        $paths = $container->get(PageStructure::class)->navigation('nav:main')['paths'][$fixture['pageId']];
        self::assertArrayNotHasKey('en', $paths);
        self::assertArrayHasKey('de', $paths);
        $db->update('page_language_state', ['published_snapshot_id' => $snapshots['en']], $state);

        $categories = $this->categoryVolume($db);
        $this->assertCategoryPart($db, $categories, $others);
        $this->assertCategoryReads($client, $db, $counter, $categories, $others[0], $peakQueries, $assertTimings);

        // Record the full menu even when the plain menu or topic exceeds its budget.
        foreach ($budgets as $kind => [, $queryLimit, $timeLimit]) {
            self::assertLessThanOrEqual($queryLimit, $metrics[$kind]['queries']);

            if ($assertTimings) {
                self::assertLessThanOrEqual($timeLimit, $metrics[$kind]['p95ms']);
            }
        }
        self::assertLessThanOrEqual(4, $metrics['navigation-two-roots']['queries']);

        if ($assertTimings) {
            self::assertLessThanOrEqual(100, $metrics['navigation-two-roots']['p95ms']);
        }

        foreach (['main', 'footer'] as $rootName) {
            self::assertSame(2, $metrics['navigation-' . $rootName]['queries']);

            if ($assertTimings) {
                self::assertLessThanOrEqual(50, $metrics['navigation-' . $rootName]['p95ms']);
            }
        }

        $db->executeStatement("UPDATE page SET type = 'page', listing_type = NULL, members = '[]' WHERE id IN (?)", [$others], [\Doctrine\DBAL\ArrayParameterType::STRING]);
        $db->executeStatement('DELETE FROM page_category WHERE term_id IN (?)', [$categories], [\Doctrine\DBAL\ArrayParameterType::STRING]);
        unset($navigation, $scoped, $homeEntry, $listingEntry, $payload, $warm, $response);
        $discovery = $container->get(\App\Core\Site\Application\PageDiscovery::class);
        $container->get(\Doctrine\ORM\EntityManagerInterface::class)->clear();
        $moduleStates = $container->get(\App\Core\Shared\Infrastructure\Persistence\DoctrineModuleStates::class);
        // Module states are read once per request (kernel.reset); each sitemap is measured like a new request.
        $moduleStates->reset();
        $counter->queries = 0;
        $counter->beginCapture();
        $sitemap = $discovery->sitemap();
        $sitemapQueries = $this->queryCount($counter);
        $sitemapBindings = $this->topicBindings($counter);
        self::assertSame(7, $sitemapQueries);
        // 15 listing and publication values, 1,000 explicit members and one parent node.
        self::assertSame(1016, $sitemapBindings);
        self::assertCount(7, array_filter($sitemap, static fn (array $entry): bool => str_contains($entry['path'], '/tag/')));
        self::assertSame([], array_filter($sitemap, static fn (array $entry): bool => str_contains($entry['path'], 'PRIVATE-PERFORMANCE-CONTENT')));
        unset($sitemap);

        // Grow both dimensions using existing volume records; restore them before later measurements.
        $original = $db->fetchAssociative('SELECT type,listing_type,members FROM page WHERE id = ?', [$fixture['otherId']]);
        self::assertIsArray($original);
        $members = array_map(strval(...), $db->fetchFirstColumn('SELECT DISTINCT page_id FROM page_tag ORDER BY page_id LIMIT 3'));
        $extraTag = \Symfony\Component\Uid\Uuid::v7()->toRfc4122();
        $db->insert('blog_term', ['id' => $extraTag, 'kind' => 'tag', 'node_id' => null, 'sort_order' => 0, 'trashed' => false], ['trashed' => \Doctrine\DBAL\Types\Types::BOOLEAN]);

        foreach (['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'] as $locale) {
            $db->insert('blog_term_translation', ['id' => \Symfony\Component\Uid\Uuid::v7()->toRfc4122(), 'term_id' => $extraTag, 'kind' => 'tag', 'locale' => $locale, 'parent_scope' => '', 'name' => 'Extra volume tag', 'slug' => 'extra-volume-tag']);
        }

        foreach ($members as $id) {
            $db->insert('page_tag', ['page_id' => $id, 'term_id' => $extraTag]);
        }
        $db->update('page', ['type' => 'listing', 'listing_type' => 'blog', 'members' => json_encode($members, JSON_THROW_ON_ERROR)], ['id' => $fixture['otherId']]);
        $container->get(\Doctrine\ORM\EntityManagerInterface::class)->clear();
        $moduleStates->reset();
        $counter->queries = 0;
        $counter->beginCapture();
        $largerSitemap = $discovery->sitemap();
        $largerSitemapQueries = $this->queryCount($counter);
        $largerSitemapBindings = $this->topicBindings($counter);
        fwrite(STDOUT, "\nN6B_SITEMAP_QUERIES " . json_encode(['oneListingOneTag' => ['queries' => $sitemapQueries, 'topicBindings' => $sitemapBindings], 'twoListingsTwoTags' => ['queries' => $largerSitemapQueries, 'topicBindings' => $largerSitemapBindings]], JSON_THROW_ON_ERROR) . "\n");
        self::assertSame($sitemapQueries, $largerSitemapQueries);
        // The second listing adds 15 values, three members and one parent node.
        self::assertSame(1035, $largerSitemapBindings);
        self::assertCount(28, array_filter($largerSitemap, static fn (array $entry): bool => str_contains($entry['path'], '/tag/')));
        $db->update('page', $original, ['id' => $fixture['otherId']]);
        $db->delete('page_tag', ['term_id' => $extraTag]);
        $db->delete('blog_term_translation', ['term_id' => $extraTag]);
        $db->delete('blog_term', ['id' => $extraTag]);
        unset($largerSitemap);
        $dashboard = $container->get(\App\Core\Content\Infrastructure\Persistence\DashboardSummary::class);
        $container->get(\Doctrine\ORM\EntityManagerInterface::class)->clear();
        $counter->queries = 0;
        $summary = $dashboard->read();
        self::assertNotNull($summary);
        fwrite(STDOUT, "\nN6B_VOLUME_DASHBOARD_QUERIES " . $counter->queries . "\n");
        self::assertSame(3, $counter->queries);
        self::assertSame(3001, array_sum(array_intersect_key($summary['pages'], array_flip(['published', 'draft', 'scheduled']))) + array_sum(array_intersect_key($summary['posts'], array_flip(['published', 'draft', 'scheduled']))));
        self::signInAs($client, self::staff('performance-editor@example.invalid', profiles: [Profile::Editorial]));
        $list = $container->get(PageAdministration::class);
        $list->listing([]);
        $listMetrics = [];

        foreach ([1, 25, 100] as $size) {
            $counter->queries = 0;
            $counter->beginCapture();
            $rows = $list->listing(['pageSize' => (string) $size, 'search' => 'performance']);
            $listMetrics[$size] = $counter->queries;
            $statements = $counter->endCapture();
            self::assertCount($size, $rows['items']);
            // The slug performance-listing matches in addition to the 2,000 page titles.
            self::assertSame(2001, $rows['total']);
            self::assertSame(0, $rows['trashTotal']);
            // The one descendant set read must be bounded to this page of results, not all site ancestors.
            $descendantReads = array_values(array_filter($statements, static fn (array $statement): bool => str_contains($statement['sql'], 'page descendant')));
            self::assertCount(1, $descendantReads);
            self::assertStringContainsString('WHERE ancestor_page.id IN (', $descendantReads[0]['sql']);
            $ids = array_column($rows['items'], 'id');
            self::assertSame([...$ids, ...$ids], array_values($descendantReads[0]['params']));

            foreach ($statements as $statement) {
                self::assertDoesNotMatchRegularExpression('/SELECT[^;]*(?:s\\.blocks|bt\\.fields|b\\.shared)/i', explode(' WHERE ', $statement['sql'])[0]);
            }
        }
        fwrite(STDOUT, "\nN5_LIST_QUERIES " . json_encode($listMetrics, JSON_THROW_ON_ERROR) . "\n");
        self::assertCount(1, array_unique(array_values($listMetrics)));
        // First measured N5 bound: four projection reads plus constant permission/configuration reads.
        self::assertLessThanOrEqual(13, max($listMetrics));
        $this->assertContentListCosts($container->get(\App\Core\Content\Application\PageEditor::class), $db, $counter);
        $page = $client->request('GET', '/api/admin/pages/' . $fixture['pageId'])->toArray();
        self::assertCount(6, $page['contents']);

        foreach ($page['contents'] as $content) {
            self::assertCount(3, $content['usedOn']);
            self::assertSame(2000, $content['usedOnCount']);
        }
        $choices = $client->request('GET', '/api/admin/pages/choices?page=2')->toArray();
        self::assertCount(25, $choices['items']);
        self::assertSame(3001, $choices['total']);
        self::assertSame(121, $choices['pages']);
        $resolved = $client->request('GET', '/api/admin/pages/choices?ids[]=' . $fixture['otherId'])->toArray();
        self::assertSame([$fixture['otherId']], array_column($resolved['items'], 'id'));
        $catalog = $client->request('GET', '/api/admin/block-types')->toArray();
        self::assertArrayNotHasKey('pages', $catalog);
        $block = (string) $db->fetchOne("SELECT block_id FROM content_block WHERE content_id = ? AND type = 'text' ORDER BY position LIMIT 1", [$fixture['contentId']]);
        $db->update('content_block_text', ['fields' => '{"body":"Unpublished shared acceptance change"}'], ['block_id' => $block, 'locale' => 'en']);
        $check = $client->request('GET', '/api/admin/pages/' . $fixture['pageId'] . '/publication-check?locale=en')->toArray();
        self::assertCount(1, $check['sharedContents']);
        self::assertCount(1999, $check['sharedContents'][0]['pages']);
        unset($check, $page, $choices, $resolved, $catalog, $rows, $statements);
        $this->assertContentBulkCosts($db, $counter);
        $this->assertBulkCosts($list, $counter);
    }

    /** @param array<array-key,mixed> $options */
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new ContentV4Kernel('test', true);
    }

    /** @param array{pageId:string,contentId:string,otherId:string,path:string,database:string}|null $committed
     * @return array{pageId:string,contentId:string,otherId:string,path:string} */
    private function publicationFixture(Connection $db, ?array $committed): array
    {
        PublicationVolume::requireDisposableDatabase($db, null !== $committed);
        $connection = $db->getNativeConnection();
        self::assertInstanceOf(\PDO::class, $connection);
        self::assertTrue($connection->inTransaction(), 'The publication fixture requires the outer test transaction.');

        if (null !== $committed) {
            self::assertSame($committed['database'], PublicationVolume::databaseIdentity($db));
        }

        return $committed ?? PublicationVolume::load($db);
    }

    /** Pages of another root that a test turns into published listings.
     * @return list<string> */
    private static function furtherListings(Connection $db): array
    {
        $ids = array_map(strval(...), $db->fetchFirstColumn("SELECT p.id FROM page p JOIN tree_node n ON n.id = p.node_id WHERE n.tree_key = 'nav:footer' AND p.type = 'page' ORDER BY p.id LIMIT 39"));
        self::assertCount(39, $ids);

        return $ids;
    }

    /** 17 categories in three levels; the second and the fourth are on each of the 1,000 posts: the volume of #2723.
     * @return list<string> */
    private function categoryVolume(Connection $db): array
    {
        $categories = [];

        for ($i = 0; $i < 17; ++$i) {
            $parent = match ($i) {
                1, 3    => $categories[0],
                2, 4    => $categories[$i - 1],
                default => null,
            };
            $categories[] = self::getContainer()->get(\App\Core\Blog\Application\WriteTaxonomy::class)->save('categories', null, ['parentId' => $parent, 'translations' => array_map(static fn (string $locale): array => ['locale' => $locale, 'name' => 'Volume ' . $i, 'slug' => 'volume-' . $i], ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'])]);
        }

        foreach ([$categories[2], $categories[4]] as $assigned) {
            self::assertSame(1000, $db->executeStatement("INSERT INTO page_category (term_id,page_id) SELECT ?,id FROM page WHERE type = 'post'", [$assigned]));
        }

        return $categories;
    }

    /** The categories alone, for the links of the menu and for the picker, with one listing and with 40. The further listings stay.
     * @param list<string> $categories
     * @param list<string> $others
     * @param int|null     $limitMs    p95 of 20 reads; null on shared machines, where only the ratio holds */
    private function assertCategoryPart(Connection $db, array $categories, array $others, ?int $limitMs = null): void
    {
        $targets = self::getContainer()->get(\App\Core\Site\Application\NavigationCategoryTargets::class);
        $reads = [
            'menu'   => static fn (): array => $targets->entries([$categories[0], $categories[2], $categories[4]]),
            'picker' => static fn (): array => $targets->entries(),
        ];
        $times = $report = [];
        $kernel = self::$kernel;
        self::assertInstanceOf(ContentV4Kernel::class, $kernel);
        $counter = $kernel->queryCounter();

        foreach ([1, 40] as $listings) {
            if (40 === $listings) {
                $db->executeStatement("UPDATE page SET type = 'listing', listing_type = 'blog' WHERE id IN (?)", [$others], [\Doctrine\DBAL\ArrayParameterType::STRING]);
            }

            $captured = [];

            foreach ($reads as $name => $read) {
                $counter->beginCapture();
                self::assertNotSame([], $read());
                $captured[$name] = $counter->endCapture();
                self::assertNotEmpty($captured[$name]);
                $times[$name][$listings] = self::sortedMs($read, null === $limitMs ? 5 : 20);
                $report[$name . $listings] = ['median' => self::middle($times[$name][$listings]), ...(null === $limitMs ? [] : ['p95' => $times[$name][$listings][18]])];
            }

            // These categories exist only in this test transaction. Explain after timing both reads
            // and before changing the number of listings or rolling back the fixture.
            if (null !== $limitMs) {
                foreach ($captured as $name => $queries) {
                    $plans = [];

                    foreach ($queries as $query) {
                        $plan = $db->fetchAllAssociative(ContentQueryCounter::planSql($db, $query['sql']), array_values($query['params']), array_values($query['types']));
                        self::assertNotEmpty($plan);
                        $plans[] = ['sql' => $query['sql'], 'plan' => $plan];
                    }
                    fwrite(STDOUT, "\nCATEGORY_PLANS " . json_encode(['read' => $name, 'listings' => $listings, 'queries' => $plans], JSON_THROW_ON_ERROR) . "\n");
                }
            }
        }
        fwrite(STDOUT, "\nCATEGORY_PART " . json_encode($report, JSON_THROW_ON_ERROR) . "\n");

        foreach ($times as $name => $byListings) {
            // One search per listing took 9 ms with one listing and 3,506 ms with 40 on MariaDB (#2723).
            self::assertLessThan(3 * self::middle($byListings[1]), self::middle($byListings[40]), $name);

            foreach ($byListings as $listings => $sorted) {
                if (null !== $limitMs) {
                    self::assertLessThanOrEqual($limitMs, $sorted[18], $name . ' with listings: ' . $listings);
                }
            }
        }
    }

    /** What the two statements of a category lookup do and return. Runs with the 40 listings of assertCategoryPart().
     * @param list<string> $categories */
    private function assertCategoryReads(\ApiPlatform\Symfony\Bundle\Test\Client $client, Connection $db, ContentQueryCounter $counter, array $categories, string $other, int $menuQueries, bool $assertTimings): void
    {
        foreach (['nav:main' => $categories[2], 'nav:footer' => $categories[4]] as $root => $leaf) {
            foreach ([$categories[0], $leaf] as $category) {
                $id = \Symfony\Component\Uid\Uuid::v7()->toRfc4122();
                $left = 1 + (int) $db->fetchOne('SELECT MAX(rgt) FROM tree_node WHERE tree_key = ?', [$root]);
                $db->insert('tree_node', ['id' => $id, 'tree_key' => $root, 'parent_id' => null, 'sort_order' => $left, 'depth' => 0, 'lft' => $left, 'rgt' => $left + 1]);
                $db->insert('navigation_entry', ['id' => $id, 'target_type' => 'category', 'target_value' => $category, 'labels' => '{}', 'visible' => true, 'new_tab' => false], ['visible' => \Doctrine\DBAL\Types\Types::BOOLEAN, 'new_tab' => \Doctrine\DBAL\Types\Types::BOOLEAN]);
            }
        }
        $targets = self::getContainer()->get(\App\Core\Site\Application\NavigationCategoryTargets::class);
        $posts = array_map(strval(...), $db->fetchFirstColumn("SELECT id FROM page WHERE type = 'post' ORDER BY id"));
        $statements = static function (callable $read) use ($counter): array {
            $counter->beginCapture();
            $read();

            return $counter->endCapture();
        };
        $rowsOf = static fn (array $reads): int => array_sum(array_map(static fn (array $read): int => count($db->fetchAllNumeric($read['sql'], array_values($read['params']), array_values($read['types']))), $reads));

        // Both roots of the menu share one lookup.
        $menu = [];
        $all = $statements(static function () use ($client, &$menu): void { $menu = $client->request('GET', '/api/navigation')->toArray(); });
        self::assertCount($menuQueries + 2, $all);
        $reads = array_slice($all, -2);
        self::assertCategoryStatements($reads, array_slice($categories, 0, 5), $posts);

        foreach (['items' => 'volume-1/volume-2', 'footer' => 'volume-3/volume-4'] as $key => $steps) {
            foreach (['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'] as $locale) {
                self::assertContains('/' . $locale . '/performance-listing/category/volume-0/' . $steps, array_column(array_column($menu[$key], 'paths'), $locale));
            }
        }
        // Listings and categories once per language. The listing names all 1,000 posts, so each comes once per category.
        self::assertSame(7 * (40 + 17) + 2 * 1000, $rowsOf($reads));

        // The first read after a request also asks for the states of the modules.
        $choices = $targets->entries();
        self::assertCount(17, $choices);
        self::assertCount(5, array_filter(array_column($choices, 'paths')));
        // The picker reads the labels first, also those of categories without a public post.
        $reads = $statements(static fn (): array => $targets->entries());
        self::assertCount(3, $reads);
        self::assertCategoryStatements(array_slice($reads, 1), $categories, $posts);
        self::assertSame(7 * (17 + 40 + 17) + 2 * 1000, $rowsOf($reads));

        $times = [];

        for ($i = 0; $i < 20; ++$i) {
            $times[] = $this->duration($client->request('GET', '/api/navigation')->getHeaders()['server-timing'][0] ?? '', 'navigation');
        }
        sort($times);
        fwrite(STDOUT, "\nMENU_WITH_CATEGORIES " . json_encode(['p95ms' => $times[18]], JSON_THROW_ON_ERROR) . "\n");

        if ($assertTimings) {
            self::assertLessThanOrEqual(100, $times[18]);
        }

        // The same posts, only as children of a listing that names none: one row per listing and category, for one post or 1,000.
        $parent = (string) $db->fetchOne('SELECT n.parent_id FROM tree_node n JOIN page p ON p.node_id = n.id WHERE p.id = ?', [$posts[0]]);
        $members = $db->fetchOne('SELECT members FROM page WHERE node_id = ?', [$parent]);
        $db->update('page', ['members' => '[]'], ['node_id' => $parent]);
        $hide = "UPDATE page SET trashed = ? WHERE type = 'post' AND id <> ?";

        foreach ([1000, 1] as $public) {
            if (1 === $public) {
                self::assertSame(999, $db->executeStatement($hide, [true, $posts[0]], [\Doctrine\DBAL\Types\Types::BOOLEAN, \Doctrine\DBAL\Types\Types::STRING]));
            }
            self::assertSame($choices, $targets->entries());
            $reads = $statements(static fn (): array => $targets->entries());
            self::assertCategoryStatements(array_slice($reads, 1), $categories, []);
            self::assertSame(7 * (17 + 40 + 17) + 2, $rowsOf($reads), 'Public posts: ' . $public);
        }
        $db->executeStatement($hide, [false, $posts[0]], [\Doctrine\DBAL\Types\Types::BOOLEAN, \Doctrine\DBAL\Types\Types::STRING]);
        $db->update('page', ['members' => $members], ['node_id' => $parent]);

        // Only the last of 1,000 members is in this category. The parent of that post stands behind this listing in the order.
        $db->insert('page_category', ['term_id' => $categories[5], 'page_id' => $posts[999]]);
        $db->update('page', ['members' => json_encode($posts, JSON_THROW_ON_ERROR)], ['id' => $other]);
        $path = $db->fetchOne("SELECT path FROM page_path WHERE page_id = ? AND locale = 'en'", [$other]);
        self::assertSame('/en/' . $path . '/category/volume-5', $targets->entries([$categories[5]])[0]['paths']['en'] ?? null);
    }

    /** No tags, no counting, and every category and every named post bound exactly once, in the second statement only.
     * @param list<array{sql:string,params:array<array-key,mixed>,types:array<array-key,mixed>}> $reads
     * @param list<string>                                                                       $categories
     * @param list<string>                                                                       $posts */
    private static function assertCategoryStatements(array $reads, array $categories, array $posts): void
    {
        self::assertSame([false, true], array_map(static fn (array $read): bool => str_contains($read['sql'], 'page_category'), $reads));

        foreach ([[], [...$categories, ...$posts]] as $index => $bound) {
            self::assertStringNotContainsString('page_tag', $reads[$index]['sql']);
            self::assertStringNotContainsString('COUNT(', $reads[$index]['sql']);
            self::assertEqualsCanonicalizing($bound, array_values(array_filter($reads[$index]['params'], static fn (mixed $value): bool => is_string($value) && \Symfony\Component\Uid\Uuid::isValid($value))));
        }
    }

    /** @param callable():mixed $read
     * @return non-empty-list<float> */
    private static function sortedMs(callable $read, int $count = 5): array
    {
        $times = [];

        do {
            $start = hrtime(true);
            $read();
            $times[] = (hrtime(true) - $start) / 1e6;
        } while (count($times) < $count);
        sort($times);

        return $times;
    }

    /** @param non-empty-list<float> $sorted */
    private static function middle(array $sorted): float
    {
        return $sorted[intdiv(count($sorted), 2)];
    }

    private function topicBindings(ContentQueryCounter $counter): int
    {
        $statements = array_values(array_filter($counter->endCapture(), static fn (array $statement): bool => str_starts_with($statement['sql'], 'WITH eligible AS (')));
        self::assertCount(1, $statements);
        $statement = array_first($statements);
        self::assertNotNull($statement);

        return count($statement['params']);
    }

    private function queryCount(ContentQueryCounter $counter): int
    {
        return $counter->queries;
    }

    private function assertContentListCosts(\App\Core\Content\Application\PageEditor $editor, Connection $db, ContentQueryCounter $counter): void
    {
        $editor->picker([]);
        $metrics = [];

        foreach ([0, 100] as $additional) {
            for ($index = 0; $index < $additional; ++$index) {
                $id = \Symfony\Component\Uid\Uuid::v7()->toRfc4122();
                $db->insert('content', ['id' => $id, 'name' => 'PRIVATE-PERFORMANCE-CONTENT-extra-' . $index, 'search_name' => mb_strtolower('PRIVATE-PERFORMANCE-CONTENT-extra-' . $index, 'UTF-8'), 'type' => 'section', 'updated_at' => '2031-03-04 10:00:00']);
                $block = \Symfony\Component\Uid\Uuid::v7()->toRfc4122();
                $db->insert('content_block', ['block_id' => $block, 'content_id' => $id, 'position' => 0, 'type' => 'text', 'type_version' => 1, 'shared' => '{}', 'omitted_in' => '[]']);
                $db->insert('content_block_text', ['block_id' => $block, 'locale' => 'en', 'fields' => '{"body":"Extra working text"}', 'search_text' => 'extra working text']);
            }

            foreach ([1, 25, 100] as $size) {
                $counter->queries = 0;
                $counter->beginCapture();
                $result = $editor->picker(['search' => 'PRIVATE-PERFORMANCE-CONTENT', 'pageSize' => (string) $size, 'sort' => 'usage', 'direction' => 'desc']);
                $metrics[$additional . ':' . $size] = $counter->queries;
                $statements = $counter->endCapture();
                self::assertCount(min($size, 6 + $additional), $result['items']);
                self::assertSame(6 + $additional, $result['total']);
                self::assertSame(2000, $result['items'][0]['usedOnCount']);
                self::assertCount(3, $result['items'][0]['usedOn']);
                self::assertSame(1997, $result['items'][0]['usedOnMore']);

                foreach ($statements as $statement) {
                    self::assertDoesNotMatchRegularExpression('/SELECT[^;]*(?:s\\.blocks|t\\.fields|b\\.shared)/i', explode(' WHERE ', $statement['sql'])[0]);
                }
            }
        }
        fwrite(STDOUT, "\nN5B_CONTENT_LIST_QUERIES " . json_encode($metrics, JSON_THROW_ON_ERROR) . "\n");
        self::assertCount(1, array_unique(array_values($metrics)));
        // Nine set reads plus constant permissions and configuration reads, measured on all page sizes.
        self::assertLessThanOrEqual(14, max($metrics));
    }

    private function assertContentBulkCosts(Connection $db, ContentQueryCounter $counter): void
    {
        $contentsColumn = $db->getDatabasePlatform() instanceof PostgreSQLPlatform ? 'CAST(contents AS TEXT)' : 'contents';
        $administration = self::getContainer()->get(\App\Core\Content\Application\ContentAdministration::class);
        $ids = array_map(strval(...), $db->fetchFirstColumn("SELECT id FROM content WHERE search_name LIKE 'private-performance-content-extra-%' ORDER BY id LIMIT 25"));
        $snapshots = $db->fetchAllAssociative("SELECT id,page_id,locale,contents FROM page_snapshot WHERE kind = 'published' ORDER BY id LIMIT 25");
        self::assertCount(25, $ids);
        self::assertCount(25, $snapshots);
        $items = [];

        foreach ($ids as $index => $id) {
            $snapshot = $snapshots[$index];
            $placement = ['contentId' => $id, 'zone' => 'main', 'position' => 6 + $index];
            $db->insert('page_content', ['page_id' => $snapshot['page_id'], 'content_id' => $id, 'zone' => 'main', 'position' => 6 + $index]);

            // Keep both published and draft placements so restore and purge exercise their distinct scopes.
            foreach ($db->fetchAllAssociative('SELECT id,contents FROM page_snapshot WHERE page_id = ? AND locale = ?', [$snapshot['page_id'], $snapshot['locale']]) as $row) {
                $contents = json_decode((string) $row['contents'], true, 16, JSON_THROW_ON_ERROR);
                self::assertIsArray($contents);
                $contents[] = $placement;
                $db->update('page_snapshot', ['contents' => json_encode($contents, JSON_THROW_ON_ERROR)], ['id' => $row['id']]);
            }
            $db->update('content', ['trashed' => false, 'version' => 1], ['id' => $id], ['trashed' => \Doctrine\DBAL\Types\Types::BOOLEAN]);
            $items[] = ['id' => (string) $id, 'version' => 1];
        }
        $metrics = [];

        foreach (['trash', 'restore', 'delete'] as $action) {
            if ('delete' === $action) {
                foreach ($items as $item) {
                    $db->update('content', ['trashed' => true], ['id' => $item['id']], ['trashed' => \Doctrine\DBAL\Types\Types::BOOLEAN]);
                }
            }
            $counter->queries = 0;
            $counter->beginCapture();
            $start = hrtime(true);
            $result = $administration->bulk(['action' => $action, 'items' => $items]);
            $metrics[$action] = ['queries' => $counter->queries, 'ms' => (hrtime(true) - $start) / 1e6];
            $statements = $counter->endCapture();
            self::assertSame(array_fill(0, 25, true), array_column($result, 'changed'), json_encode($result, JSON_THROW_ON_ERROR));

            $snapshotReads = 0;

            foreach ($statements as $statement) {
                if (str_starts_with($statement['sql'], 'SELECT id,fields,contents FROM page_snapshot')) {
                    ++$snapshotReads;
                    self::assertSame('SELECT id,fields,contents FROM page_snapshot WHERE ' . $contentsColumn . ' LIKE ?' . ('restore' === $action ? " AND kind = 'published'" : ''), $statement['sql']);
                    self::assertCount(1, $statement['params']);
                    self::assertContains(array_first($statement['params']), array_map(static fn (string $id): string => '%' . $id . '%', $ids));
                }
            }
            self::assertSame('trash' === $action ? 0 : 25, $snapshotReads);
            $items = array_map(static fn (array $item): array => ['id' => $item['id'], 'version' => $item['version'] + 1], $items);
        }
        fwrite(STDOUT, "\nN5B_CONTENT_BULK_QUERIES " . json_encode($metrics, JSON_THROW_ON_ERROR) . "\n");
        // Includes draft refreshes: three page reads and three statements per published page language.
        self::assertLessThanOrEqual(1330, $metrics['trash']['queries']);
        self::assertLessThanOrEqual(1429, $metrics['restore']['queries']);
        self::assertLessThanOrEqual(1701, $metrics['delete']['queries']);

        foreach ($ids as $id) {
            self::assertSame(0, (int) $db->fetchOne('SELECT COUNT(*) FROM page_snapshot WHERE ' . $contentsColumn . ' LIKE ?', ['%' . $id . '%']));
        }
    }

    private function assertBulkCosts(PageAdministration $administration, ContentQueryCounter $counter): void
    {
        foreach (['nav:main', 'nav:footer', 'test:n3-volume'] as $root) {
            self::getContainer()->get(Trees::class)->rebuild($root);
        }
        $metrics = [];

        foreach ([1, 25, 100] as $size) {
            $query = ['search' => 'performance', 'pageSize' => (string) $size];
            $selection = static fn (array $row): array => ['id' => $row['id'], 'version' => $row['version'], 'publicationRevision' => $row['publicationRevision']];
            $items = array_map($selection, $administration->listing($query)['items']);
            $counter->queries = 0;
            $trash = $administration->bulk(['action' => 'trash', 'items' => $items]);
            $trashQueries = $counter->queries;
            self::assertSame(array_fill(0, $size, true), array_column($trash, 'changed'));
            $trashed = $administration->listing($query + ['status' => 'trash'])['items'];
            self::assertEqualsCanonicalizing(array_column($items, 'id'), array_column($trashed, 'id'));
            $items = array_map($selection, $trashed);
            $counter->queries = 0;

            // Aggregate SQL counts without retaining the tree/path write parameters.
            $counter->beginQueryCounts();
            $start = hrtime(true);
            $deleted = $administration->bulk(['action' => 'delete', 'items' => $items, 'confirmPaths' => true]);
            $metrics[$size] = ['trash' => $trashQueries, 'delete' => $counter->queries, 'perItem' => $counter->queries / $size, 'deleteMs' => (hrtime(true) - $start) / 1e6];
            $counts = $counter->endQueryCounts();
            $treeQueries = $membershipQueries = 0;

            foreach ($counts as $sql => $count) {
                if (str_starts_with($sql, 'UPDATE tree_node ') || str_starts_with($sql, 'DELETE FROM tree_node ') || str_starts_with($sql, 'SELECT n.id, n.parent_id, n.sort_order,')) {
                    $treeQueries += $count;
                }

                if (str_starts_with($sql, 'SELECT id,members FROM page ') || str_starts_with($sql, 'UPDATE page SET members = ')) {
                    $membershipQueries += $count;
                }
                self::assertFalse(str_starts_with($sql, 'INSERT INTO page_path '), 'Deleting leaves must not rewrite surviving paths.');
            }
            $metrics[$size]['treeQueries'] = $treeQueries;
            $metrics[$size]['membershipQueries'] = $membershipQueries;
            unset($counts);
            self::assertSame(array_fill(0, $size, true), array_column($deleted, 'changed'), json_encode($deleted, JSON_THROW_ON_ERROR));

            if (25 === $size) {
                // One more indexed read for each item than before (#2985): the publication revision is checked again under the tree fence.
                self::assertLessThanOrEqual(159 + $size, $trashQueries, json_encode($metrics[$size], JSON_THROW_ON_ERROR));
                self::assertLessThanOrEqual(1465 + $size, $metrics[$size]['delete']);
            }
        }
        fwrite(STDOUT, "\nN5_BULK_QUERIES " . json_encode($metrics, JSON_THROW_ON_ERROR) . "\n");
    }

    /** @return array{queries:int,p95ms:float} */
    private function metric(int $queries = 0, float $p95ms = 0.0): array
    {
        return ['queries' => $queries, 'p95ms' => $p95ms];
    }

    private function duration(string $header, string $metric): float
    {
        if (1 !== preg_match('/(?:^|,\s*)' . preg_quote($metric, '/') . ';dur=([0-9.]+)/', $header, $match)) {
            self::fail('Missing non-production Server-Timing metric ' . $metric);
        }

        return (float) $match[1];
    }
}
