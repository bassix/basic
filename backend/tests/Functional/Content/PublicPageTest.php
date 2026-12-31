<?php

declare(strict_types=1);

namespace App\Tests\Functional\Content;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Content\Application\Blocks\BlockStore;
use App\Core\Content\Application\ContentModel;
use App\Core\Content\Application\ContentReader;
use App\Core\Content\Application\ContentStore;
use App\Core\Content\Application\DevelopmentPages;
use App\Core\Content\Application\PagePaths;
use App\Core\Content\Application\PageReader;
use App\Core\Content\Application\PageStore;
use App\Core\Content\Application\PageTargets;
use App\Core\Content\Domain\Block;
use App\Core\Content\Domain\Content;
use App\Core\Content\Domain\Page;
use App\Core\Content\Domain\PageContent;
use App\Core\Content\Domain\PageTranslation;
use App\Core\Content\Infrastructure\Persistence\DbalContentStore;
use App\Core\Content\Infrastructure\Persistence\DbalPageStore;
use App\Core\Content\Infrastructure\Persistence\DevelopmentFixture;
use App\Core\Content\Infrastructure\Persistence\PageWriteScope;
use App\Core\Content\Presentation\Api\PageController;
use App\Core\Content\Presentation\Console\DevelopmentFixtureCommand;
use App\Core\Media\Application\MediaWriteLock;
use App\Core\Media\Domain\MediaAsset;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Seeder;
use App\Core\Shared\Application\SiteLanguages;
use App\Core\Shared\Application\Trees;
use App\Tests\Support\ContentV4Kernel;
use App\Tests\Support\FixedClock;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\ParameterType;
use Doctrine\DBAL\Types\Types;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\Console\Tester\CommandTester;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Component\Uid\Uuid;

#[Group('content-v4')]
#[Group('critical')]
final class PublicPageTest extends ApiTestCase
{
    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    public function testReadUsesOnlyPublishedSnapshotsSharesContentsAndPreservesCacheContract(): void
    {
        $client = self::createClient();
        self::getContainer()->get(DevelopmentPages::class)->load();
        self::assertSame('v4', $client->request('GET', '/api/site', ['headers' => ['Accept' => 'application/json']])->toArray()['contentModel']);
        $db = self::getContainer()->get(Connection::class);
        $db->executeStatement('UPDATE content SET name = ?', ['private-editor-canary']);
        $db->executeStatement(
            'UPDATE page_translation SET title = ?, eyebrow = ?',
            ['private-working-title-canary', 'private-working-eyebrow-canary'],
        );

        foreach ($db->fetchAllAssociative('SELECT id,fields FROM page_snapshot') as $snapshot) {
            $fields = json_decode((string) $snapshot['fields'], true, 16, \JSON_THROW_ON_ERROR);
            $db->update('page_snapshot', ['fields' => json_encode([...$fields, 'publishedAt' => '2026-02-08T00:00:00Z'], \JSON_THROW_ON_ERROR)], ['id' => $snapshot['id']]);
        }
        $response = $client->request('GET', '/api/pages/en/');
        self::assertResponseIsSuccessful();
        $page = $response->toArray();
        self::assertSame('Home', $page['title']);
        self::assertArrayNotHasKey('eyebrow', $page);
        self::assertNull($page['publishedAt']);
        self::assertSame(['References'], array_column($page['children'], 'title'));
        self::assertArrayNotHasKey('publishedAt', $page['children'][0]);
        self::assertSame('/en', $page['href']);
        self::assertSame(['First home content.', 'Second shared content.'], array_map(static fn (array $content): string => trim(strip_tags($content['blocks'][0]['fields']['body']['html'])), $page['contents']));
        self::assertSame(['de', 'en'], array_column($page['seo']['alternates'], 'locale'));
        self::assertSame(['Home'], array_column($page['breadcrumbs'], 'name'));
        $openapi = self::getContainer()->get('api_platform.openapi.factory')();
        self::assertSame('publishedPageV4', $openapi->getPaths()->getPath('/api/pages/{locale}/{path}')?->getGet()?->getOperationId());
        $wire = $response->getContent();

        foreach ([
            'private-editor-canary',
            'private-working-title-canary',
            'private-working-eyebrow-canary',
            'body_markdown',
            'accessGroups',
            'published_snapshot_id',
        ] as $private) {
            self::assertStringNotContainsString($private, $wire);
        }
        self::assertStringContainsString('public', $response->getHeaders()['cache-control'][0]);
        self::assertStringContainsString('max-age=60', $response->getHeaders()['cache-control'][0]);
        self::assertContains('Accept', $response->getHeaders()['vary']);
        self::assertArrayHasKey('server-timing', $response->getHeaders());
        $production = new PageController(self::getContainer()->get(PageReader::class), 'prod')(Request::create('/api/pages/en/'), 'en');
        self::assertFalse($production->headers->has('Server-Timing'));
        self::assertSame('Accept', $production->headers->get('Vary'));
        self::assertSame($response->getHeaders()['cache-control'][0], $production->headers->get('Cache-Control'));
        $etag = $response->getHeaders()['etag'][0];
        $client->request('GET', '/api/pages/en/', ['headers' => ['If-None-Match' => $etag]]);
        self::assertResponseStatusCodeSame(304);
        $shared = $client->request('GET', '/api/pages/en/references')->toArray();
        self::assertSame($page['contents'][1], $shared['contents'][0]);
        self::assertSame(['/en', '/en/references'], array_column($shared['breadcrumbs'], 'path'));
        self::assertSame(['/de/referenzen', '/en/references'], array_column($shared['seo']['alternates'], 'path'));
        $targets = self::getContainer()->get(PageTargets::class)->public('en');
        self::assertSame('/en', $targets[$page['id']]['href']);
        self::assertSame('/en/references', $targets[$shared['id']]['href']);

        foreach (['/api/pages/fr/', '/api/pages/en/unknown', '/api/pages/zz/', '/api/pages/en/bad_slug'] as $missing) {
            $client->request('GET', $missing);
            self::assertResponseStatusCodeSame(404);
        }
        $db->update('page', ['trashed' => true], ['id' => $page['id']], ['trashed' => Types::BOOLEAN]);
        $client->request('GET', '/api/pages/en/');
        self::assertResponseStatusCodeSame(404);
    }

    public function testChildTeasersUseOneExtraImageBatchAndOnlyPublicVariants(): void
    {
        self::bootKernel();
        $container = self::getContainer();
        $container->get(DevelopmentPages::class)->load();
        $db = $container->get(Connection::class);
        $reader = $container->get(PageReader::class);
        $child = $reader->byPath('en', 'references');
        self::assertNotNull($child);
        $asset = new MediaAsset(Uuid::v7()->toRfc4122(), str_repeat('c', 64));
        $asset->addVariant(160, 80, 16);
        $asset->alt = ['en' => 'Child teaser'];
        $asset->markReady();
        $asset->decideRelease([['name' => 'w160', 'width' => 160, 'height' => 80, 'mime' => 'image/webp', 'bytes' => 16, 'checksum' => str_repeat('d', 64)]], []);
        $entities = $container->get(EntityManagerInterface::class);
        $entities->persist($asset);
        $entities->flush();

        foreach ($db->fetchAllAssociative('SELECT id,fields FROM page_snapshot WHERE page_id = ?', [$child->id]) as $row) {
            $fields = json_decode((string) $row['fields'], true, 16, \JSON_THROW_ON_ERROR);
            $db->update('page_snapshot', ['fields' => json_encode([...$fields, 'teaserMediaId' => $asset->id], \JSON_THROW_ON_ERROR), 'teaser_media_id' => $asset->id], ['id' => $row['id']]);
        }
        $kernel = self::$kernel;
        self::assertInstanceOf(ContentV4Kernel::class, $kernel);
        $counter = $kernel->queryCounter();
        $counter->queries = 0;
        $page = $reader->byPath('en', '');
        self::assertNotNull($page);
        fwrite(STDOUT, "\nN6B_CHILD_IMAGE_PAGE_QUERIES " . $counter->queries . "\n");
        self::assertSame(5, $counter->queries, 'Four existing text-page reads plus one image batch, including child selection.');
        self::assertNull($page->teaserMedia);
        self::assertSame('Child teaser', $page->children[0]['teaserMedia']['alt']);
        self::assertSame(['variants', 'alt'], array_keys($page->children[0]['teaserMedia']));

        $asset->decideRelease(null, []);
        $entities->flush();
        $withdrawn = $reader->byPath('en', 'references');
        self::assertNotNull($withdrawn);
        self::assertNull($withdrawn->teaserMedia);
        self::assertTrue($withdrawn->seo['hasHeadImage']);
        self::assertStringNotContainsString($asset->id, json_encode($withdrawn, \JSON_THROW_ON_ERROR));
    }

    public function testPathsAreStoredAndStaleSavesCannotChangeThem(): void
    {
        self::bootKernel();
        $container = self::getContainer();
        $container->get(DevelopmentPages::class)->load();
        $reader = $container->get(PageReader::class);
        $home = $reader->byPath('en', '');
        self::assertNotNull($home);
        $db = $container->get(Connection::class);
        $entryId = (string) $db->fetchOne('SELECT node_id FROM page WHERE id = ?', [$home->id]);
        $contents = array_map(static fn ($content, int $position): PageContent => new PageContent($content->id, position: $position), $home->contents, array_keys($home->contents));
        $page = new Page($home->id, $entryId, [new PageTranslation('en', 'Changed home', 'changed'), new PageTranslation('de', 'Home', ''), new PageTranslation('fr', 'Home', '')], $contents);
        $store = $container->get(PageStore::class);
        $store->save($page, 1);
        self::assertSame($home->id, $container->get(PagePaths::class)->resolve('en', 'changed')?->pageId);
        self::assertSame('Home', $reader->byPath('en', 'changed')?->title, 'Changing the working copy never changes published fields.');
        self::assertCount(2, $container->get(ContentReader::class)->usages($home->contents[1]->id));

        try {
            $store->save($page, 1);
            self::fail('A stale version must fail.');
        } catch (Rejected $error) {
            self::assertSame('version_conflict', $error->getMessage());
            self::assertSame(2, $error->members['currentVersion'] ?? null);
        }
        self::assertSame('changed/references', $reader->published((string) $db->fetchOne('SELECT id FROM page WHERE id <> ?', [$home->id]), 'en')?->path);
    }

    public function testPublishedSnapshotContactsAreOmittedFromEveryPublicPlainTextField(): void
    {
        $client = self::createClient();
        $container = self::getContainer();
        $container->get(DevelopmentPages::class)->load();
        $db = $container->get(Connection::class);
        $fixture = json_decode((string) file_get_contents(\dirname(__DIR__, 4) . '/frontend/libs/core/testing/published-page-canary.json'), true, 32, \JSON_THROW_ON_ERROR);

        foreach ($db->fetchAllAssociative('SELECT id, fields FROM page_snapshot WHERE locale = ? AND kind = ?', ['en', 'published']) as $snapshot) {
            $fields = json_decode((string) $snapshot['fields'], true, 16, \JSON_THROW_ON_ERROR);
            $db->update('page_snapshot', ['fields' => json_encode([...$fields, ...$fixture['stored']], \JSON_THROW_ON_ERROR)], ['id' => $snapshot['id']]);
        }
        $db->executeStatement('UPDATE navigation_entry SET labels = ?', [json_encode(['en' => $fixture['stored']['title']], \JSON_THROW_ON_ERROR)]);
        $response = $client->request('GET', '/api/pages/en/references');
        self::assertResponseIsSuccessful();
        $page = $response->toArray();

        // This exact projection is rendered by the SSR test, including its HTTP transfer cache and metadata.
        foreach (['title', 'excerpt', 'eyebrow', 'seo', 'breadcrumbs'] as $field) {
            self::assertSame($fixture['page'][$field], $page[$field]);
        }
        $targets = $container->get(PageTargets::class)->public('en');
        self::assertSame($page['title'], $targets[$page['id']]['title']);
        $db->executeStatement('UPDATE navigation_entry SET labels = ?', ['{}']);
        $fallbackResponse = $client->request('GET', '/api/pages/en/references');
        self::assertSame($page['breadcrumbs'], $fallbackResponse->toArray()['breadcrumbs'], 'Published title fallbacks omit the same contacts as labels.');
        $parentResponse = $client->request('GET', '/api/pages/en/');
        $card = array_find($parentResponse->toArray()['children'], static fn (array $row): bool => $row['id'] === $page['id']);
        self::assertNotNull($card);
        self::assertSame($page['title'], $card['title']);
        $wire = $response->getContent() . $fallbackResponse->getContent() . $parentResponse->getContent() . json_encode($targets, \JSON_THROW_ON_ERROR);

        foreach ($fixture['contacts'] as $contact) {
            foreach ([$contact, base64_encode($contact), strrev($contact)] as $canary) {
                self::assertStringNotContainsString($canary, $wire);
            }
        }
    }

    public function testSixContentsWithTenBlocksUseAtMostTenQueriesIncludingProjection(): void
    {
        self::bootKernel();
        $container = self::getContainer();
        $container->get(DevelopmentPages::class)->load();
        $db = $container->get(Connection::class);
        $placements = [];
        $source = $db->fetchAssociative('SELECT * FROM content_snapshot WHERE locale = ? AND kind = ?', ['en', 'published']);
        self::assertIsArray($source);
        $entities = $container->get(EntityManagerInterface::class);

        for ($i = 0; $i < 6; ++$i) {
            $blocks = [];

            for ($j = 0; $j < 10; ++$j) {
                $asset = new MediaAsset(Uuid::v7()->toRfc4122(), str_repeat('a', 64));
                $asset->addVariant(160, 80, 16);
                $asset->markReady();
                $asset->alt = ['en' => 'Library alt'];
                $asset->decideRelease([['name' => 'w160', 'width' => 160, 'height' => 80, 'mime' => 'image/webp', 'bytes' => 16, 'checksum' => str_repeat('b', 64)]], []);
                $entities->persist($asset);
                $blocks[] = new Block(Uuid::v7()->toRfc4122(), 'image', 1, ['media' => $asset->id, 'variant' => 'full'], ['en' => ['alt' => 'Published image ' . $i . ':' . $j]]);
            }
            $entities->flush();
            $content = new Content(Uuid::v7()->toRfc4122(), 'Internal measurement section', $blocks);
            $container->get(ContentStore::class)->save($content, 0);
            $snapshot = Uuid::v7()->toRfc4122();
            $db->insert('content_snapshot', [...$source, 'id' => $snapshot, 'content_id' => $content->id, 'blocks' => json_encode(array_map(static fn (Block $block): array => $block->toArray(), $blocks), \JSON_THROW_ON_ERROR), 'created_at' => new \DateTimeImmutable((string) $source['created_at'], new \DateTimeZone('UTC'))], ['noindex' => ParameterType::BOOLEAN, 'nofollow' => ParameterType::BOOLEAN, 'created_at' => Types::DATETIME_IMMUTABLE, 'created_by' => Types::STRING, 'seo_title' => Types::STRING, 'meta_description' => Types::STRING, 'teaser_media_id' => Types::STRING]);
            $db->insert('content_language_state', ['content_id' => $content->id, 'locale' => 'en', 'state' => 'published', 'published_snapshot_id' => $snapshot, 'version' => 1], ['version' => Types::INTEGER]);
            $placements[] = ['contentId' => $content->id, 'zone' => 'main', 'position' => $i];
        }
        $home = $container->get(PageReader::class)->byPath('en', '');
        self::assertNotNull($home);
        $db->executeStatement('UPDATE page_snapshot SET contents = ? WHERE page_id = ? AND locale = ?', [json_encode($placements, \JSON_THROW_ON_ERROR), $home->id, 'en']);
        self::assertInstanceOf(ContentV4Kernel::class, self::$kernel);
        $counter = self::$kernel->queryCounter();
        $counter->queries = 0;
        $measured = $container->get(PageReader::class)->byPath('en', '');
        $queries = $counter->queries;
        self::assertNotNull($measured);
        self::assertCount(6, $measured->contents);
        self::assertCount(10, $measured->contents[5]->blocks);
        self::assertSame('Published image 5:9', $measured->contents[5]->blocks[9]['fields']['alt']);
        self::assertNotEmpty($measured->contents[5]->blocks[9]['fields']['media']['variants']);
        fwrite(STDOUT, "\nN6B_PARENT_PAGE_QUERIES $queries\n");
        self::assertSame(5, $queries, 'Path, alternates, ancestor/child batch, contents and one image batch.');
        self::assertLessThanOrEqual(10, $queries, 'The public page query budget is ten, including block projection.');
    }

    public function testCollisionsAndStaleContentWritesRollBackWithoutStealingBlocks(): void
    {
        self::bootKernel();
        $container = self::getContainer();
        $container->get(DevelopmentPages::class)->load();
        $db = $container->get(Connection::class);
        $reader = $container->get(PageReader::class);
        $home = $reader->byPath('en', '');
        $other = $reader->byPath('en', 'references');
        self::assertNotNull($home);
        self::assertNotNull($other);
        $entry = (string) $db->fetchOne('SELECT node_id FROM page WHERE id = ?', [$other->id]);

        try {
            $container->get(PageStore::class)->save(new Page($other->id, $entry, [new PageTranslation('en', 'Collision', '')]), 1);
            self::fail('A current path cannot be taken from another page.');
        } catch (Rejected $error) {
            self::assertSame(409, $error->reason->status());
            self::assertSame('route_collision', $error->getMessage());
        }
        self::assertSame('references', $reader->published($other->id, 'en')?->path);
        $id = $home->contents[0]->id;
        $blocks = $container->get(BlockStore::class)->find($id);
        $store = $container->get(ContentStore::class);
        $store->save(new Content($id, 'Changed working label', $blocks), 1);

        try {
            $store->save(new Content($id, 'Stale label', $blocks), 1);
            self::fail('A stale content version cannot write.');
        } catch (Rejected $error) {
            self::assertSame(2, $error->members['currentVersion'] ?? null);
        }
        self::assertSame('Changed working label', $db->fetchOne('SELECT name FROM content WHERE id = ?', [$id]));
        $sharedBlocks = $container->get(BlockStore::class)->find($home->contents[1]->id);

        try {
            $store->save(new Content($id, 'Steal block', $sharedBlocks), 2);
            self::fail('A block cannot change owners.');
        } catch (Rejected $error) {
            self::assertSame('validation', $error->getMessage());
        }
        self::assertSame(2, (int) $db->fetchOne('SELECT version FROM content WHERE id = ?', [$id]));
        self::assertSame($home->contents[1]->id, $container->get(BlockStore::class)->owner($sharedBlocks[0]->id));
    }

    public function testDevelopmentFixtureRefusesProductionAndDisabledModelBeforeWriting(): void
    {
        self::bootKernel();
        $container = self::getContainer();

        foreach ([['prod', 'v4'], ['test', 'v3']] as [$environment, $model]) {
            $fixture = new DevelopmentFixture(
                $container->get(Connection::class),
                $container->get(Trees::class),
                $container->get(ContentStore::class),
                $container->get(PageStore::class),
                new ContentModel($model),
                $container->get(Clock::class),
                $environment,
                self::createStub(Seeder::class),
                $container->get(PageWriteScope::class),
                $container->get(SiteLanguages::class),
            );

            try {
                $fixture->load();
                self::fail('The development fixture must refuse this configuration.');
            } catch (\LogicException) {
                self::assertSame(0, (int) $container->get(Connection::class)->fetchOne('SELECT COUNT(*) FROM page'));
            }
        }
    }

    public function testDevelopmentFixtureLoadsOnlyTheEnabledLanguagesAndNamesTheSkippedOnes(): void
    {
        self::bootKernel();
        $container = self::getContainer();
        $db = $container->get(Connection::class);
        $fixture = $this->fixtureForLanguages(['de', 'pl']);
        $tester = new CommandTester(new DevelopmentFixtureCommand($fixture));

        self::assertSame(0, $tester->execute([]));
        self::assertStringNotContainsString('/en', $tester->getDisplay());
        self::assertStringContainsString('/de, /de/referenzen', $tester->getDisplay());
        self::assertStringNotContainsString('/fr', $tester->getDisplay());
        self::assertSame(
            "V4 fixture loaded: /de, /de/referenzen, /pl, /pl/references.\nSkipped the default fixture languages: en, fr.\n",
            $tester->getDisplay(true),
        );
        self::assertStringContainsString('Skipped the default fixture languages: en, fr.', $tester->getDisplay());
        self::assertSame(['de', 'pl'], $db->fetchFirstColumn('SELECT DISTINCT locale FROM page_language_state ORDER BY locale'));
        self::assertSame(['de', 'pl'], $db->fetchFirstColumn('SELECT DISTINCT locale FROM content_language_state ORDER BY locale'));
        self::assertSame(2, (int) $db->fetchOne('SELECT COUNT(*) FROM page'));
    }

    public function testDevelopmentFixtureCommandFailsWithAMessageWhenNoLanguageIsEnabled(): void
    {
        self::bootKernel();
        $container = self::getContainer();
        $db = $container->get(Connection::class);
        $fixture = $this->fixtureForLanguages([]);
        $tester = new CommandTester(new DevelopmentFixtureCommand($fixture));

        self::assertSame(1, $tester->execute([]));
        self::assertStringContainsString('The development fixture requires at least one enabled language.', $tester->getDisplay());
        self::assertSame(0, (int) $db->fetchOne('SELECT COUNT(*) FROM page'));
    }

    public function testDevelopmentFixtureCommandNamesAllLoadedFixtureLanguages(): void
    {
        self::bootKernel();
        $fixture = $this->fixtureForLanguages(['en', 'de', 'pl', 'fr', 'es', 'nl', 'it']);
        $tester = new CommandTester(new DevelopmentFixtureCommand($fixture));

        self::assertSame(0, $tester->execute([]));
        self::assertSame(
            "V4 fixture loaded: /en, /en/references, /de, /de/referenzen; /fr is unpublished.\n",
            $tester->getDisplay(true),
        );
        $db = self::getContainer()->get(Connection::class);
        self::assertSame(['de', 'en', 'fr'], $db->fetchFirstColumn('SELECT DISTINCT locale FROM page_language_state ORDER BY locale'));
        self::assertSame(['de', 'en'], $db->fetchFirstColumn("SELECT DISTINCT locale FROM page_language_state WHERE state = 'published' ORDER BY locale"));
        self::assertSame(['fr'], $db->fetchFirstColumn("SELECT DISTINCT locale FROM page_language_state WHERE state = 'draft'"));
    }

    public function testDevelopmentFixturePublishesTheFirstEnabledLanguageForTheNativeProbe(): void
    {
        self::bootKernel();
        $db = self::getContainer()->get(Connection::class);
        $tester = new CommandTester(new DevelopmentFixtureCommand($this->fixtureForLanguages(['pl', 'en', 'de', 'fr'])));

        self::assertSame(0, $tester->execute([]));
        self::assertStringContainsString('V4 fixture loaded: /pl, /pl/references, /en, /en/references; /de is unpublished.', $tester->getDisplay());
        self::assertSame(['en', 'pl'], $db->fetchFirstColumn("SELECT DISTINCT locale FROM page_language_state WHERE state = 'published' ORDER BY locale"));
        self::assertSame(['de'], $db->fetchFirstColumn("SELECT DISTINCT locale FROM page_language_state WHERE state = 'draft'"));
        self::assertStringNotContainsString('disabled', $tester->getDisplay());
    }

    /** @return iterable<string, array{string}> */
    public static function singleFixtureLanguages(): iterable
    {
        foreach (['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'] as $locale) {
            yield $locale => [$locale];
        }
    }

    #[\PHPUnit\Framework\Attributes\DataProvider('singleFixtureLanguages')]
    public function testDevelopmentFixtureSucceedsWithOneEnabledLanguageAndStoresNoDisabledLanguage(string $locale): void
    {
        self::bootKernel();
        $db = self::getContainer()->get(Connection::class);
        $tester = new CommandTester(new DevelopmentFixtureCommand($this->fixtureForLanguages([$locale])));

        self::assertSame(0, $tester->execute([]));
        self::assertStringContainsString('/' . $locale, $tester->getDisplay());
        self::assertSame(2, (int) $db->fetchOne('SELECT COUNT(*) FROM page'));

        foreach (['page_translation', 'page_language_state', 'content_language_state', 'page_snapshot', 'content_snapshot', 'page_public_content'] as $table) {
            self::assertSame([$locale], $db->fetchFirstColumn('SELECT DISTINCT locale FROM ' . $table), $table);
        }
        self::assertSame(['published'], $db->fetchFirstColumn('SELECT DISTINCT state FROM page_language_state'));
        self::assertSame(['published'], $db->fetchFirstColumn('SELECT DISTINCT state FROM content_language_state'));

        foreach ($db->fetchFirstColumn('SELECT labels FROM navigation_entry') as $labels) {
            self::assertIsString($labels);
            self::assertSame([$locale], array_keys(json_decode($labels, true, flags: \JSON_THROW_ON_ERROR)));
        }

        foreach ($db->fetchFirstColumn('SELECT blocks FROM content_snapshot') as $blocks) {
            self::assertIsString($blocks);

            foreach (json_decode($blocks, true, flags: \JSON_THROW_ON_ERROR) as $block) {
                self::assertSame([$locale], array_keys($block['translations']));
            }
        }
    }

    public function testBreadcrumbVisibilityIncludesStartAndExcludesEnd(): void
    {
        self::bootKernel();
        $container = self::getContainer();
        $container->get(DevelopmentPages::class)->load();
        $db = $container->get(Connection::class);
        $reader = $container->get(PageReader::class);
        $home = $reader->byPath('en', '');
        self::assertNotNull($home);
        $now = $container->get(Clock::class)->now();

        foreach ([[$now->modify('+1 second'), null, ['References']], [$now, null, ['Home', 'References']], [null, $now, ['References']], [null, $now->modify('+1 second'), ['Home', 'References']]] as [$from, $until, $names]) {
            $db->update('page', ['visible_from' => $from, 'visible_until' => $until], ['id' => $home->id], ['visible_from' => Types::DATETIME_IMMUTABLE, 'visible_until' => Types::DATETIME_IMMUTABLE]);
            $child = $reader->byPath('en', 'references');
            self::assertNotNull($child);
            self::assertSame($names, array_column($child->breadcrumbs, 'name'));
        }
    }

    public function testEverySaveWritesUtcDatesEvenWithANonUtcDefaultTimezone(): void
    {
        self::bootKernel();
        $container = self::getContainer();
        $container->get(DevelopmentPages::class)->load();
        $db = $container->get(Connection::class);
        $home = $container->get(PageReader::class)->byPath('en', '');
        self::assertNotNull($home);
        $entry = (string) $db->fetchOne('SELECT node_id FROM page WHERE id = ?', [$home->id]);
        $zone = date_default_timezone_get();

        try {
            date_default_timezone_set('Pacific/Auckland');
            $clock = new FixedClock('2031-03-05 23:00:00+13:00');
            $pages = new DbalPageStore($db, $container->get(PagePaths::class), $container->get(ContentModel::class), $container->get(SiteLanguages::class), $clock, $container->get(PageWriteScope::class));
            $contents = new DbalContentStore($db, $container->get(BlockStore::class), $container->get(ContentModel::class), $container->get('app.content.block_validator'), $container->get(SiteLanguages::class), $clock, $container->get(PageWriteScope::class), $container->get(MediaWriteLock::class));
            $from = new \DateTimeImmutable('2031-03-05 23:00:00');
            $until = $from->modify('+1 day');
            $page = new Page($home->id, $entry, [new PageTranslation('en', 'Home', ''), new PageTranslation('de', 'Home', ''), new PageTranslation('fr', 'Home', '')], visibleFrom: $from, visibleUntil: $until, publishedAt: $from);
            $blocks = $container->get(BlockStore::class)->find($home->contents[0]->id);
            $content = new Content(Uuid::v7()->toRfc4122(), 'UTC content', [new Block(Uuid::v7()->toRfc4122(), 'text', 1, [], ['en' => ['body' => 'UTC']])]);
            $contents->save($content, 0);
            self::assertSame('2031-03-05 10:00:00', $db->fetchOne('SELECT updated_at FROM content WHERE id = ?', [$content->id]));
            $contents->save(new Content($home->contents[0]->id, 'Changed', $blocks), 1);
            self::assertSame('2031-03-05 10:00:00', $db->fetchOne('SELECT updated_at FROM content WHERE id = ?', [$home->contents[0]->id]));
            $pages->save($page, 1);
            $row = $db->fetchAssociative('SELECT updated_at, visible_from, visible_until, published_at FROM page WHERE id = ?', [$home->id]);
            self::assertSame(['updated_at' => '2031-03-05 10:00:00', 'visible_from' => '2031-03-05 10:00:00', 'visible_until' => '2031-03-06 10:00:00', 'published_at' => '2031-03-05 10:00:00'], $row);
            $new = new Page(Uuid::v7()->toRfc4122(), Uuid::v7()->toRfc4122(), [new PageTranslation('en', 'New page', 'new')], visibleFrom: $from, visibleUntil: $until, publishedAt: $from);
            $container->get(Trees::class)->insertChild('nav:main', $new->entryId, $entry);
            $db->insert('navigation_entry', ['id' => $new->entryId, 'labels' => '{"en":"New"}', 'target_type' => 'managed', 'target_value' => $new->id, 'visible' => true, 'new_tab' => false], ['visible' => Types::BOOLEAN, 'new_tab' => Types::BOOLEAN]);
            $pages->save($new, 0);
            self::assertSame($row, $db->fetchAssociative('SELECT updated_at, visible_from, visible_until, published_at FROM page WHERE id = ?', [$new->id]));
        } finally {
            date_default_timezone_set($zone);
        }
    }

    public function testGroupAndPagePathsCollideInBothSaveOrders(): void
    {
        self::bootKernel();
        $container = self::getContainer();
        $container->get(DevelopmentPages::class)->load();
        $db = $container->get(Connection::class);
        $reader = $container->get(PageReader::class);
        $other = $reader->byPath('en', 'references');
        self::assertNotNull($other);
        $group = Uuid::v7()->toRfc4122();
        $container->get(Trees::class)->insertChild('nav:main', $group, null);
        $db->insert('navigation_entry', ['id' => $group, 'labels' => '{"en":"Group"}', 'target_type' => 'group', 'target_value' => '', 'address' => '{"enabled":true,"slugs":{"en":{"slug":"references","automatic":false}}}', 'visible' => true, 'new_tab' => false], ['visible' => Types::BOOLEAN, 'new_tab' => Types::BOOLEAN]);
        $paths = $container->get(PagePaths::class);

        try {
            $paths->rebuild($group);
            self::fail('A group cannot take a page address.');
        } catch (Rejected $error) {
            self::assertSame('route_collision', $error->getMessage());
        }
        self::assertSame($other->id, $paths->resolve('en', 'references')?->pageId);
        $container->get('doctrine')->resetManager();
        $db->update('navigation_entry', ['address' => '{"enabled":true,"slugs":{"en":{"slug":"group","automatic":false}}}'], ['id' => $group]);
        $paths->rebuild($group);
        self::assertSame($group, $paths->resolve('en', 'group')?->entryId);
        self::assertNull($paths->resolve('en', 'group')?->pageId);
        self::assertNull($reader->byPath('en', 'group'));
        $entry = (string) $db->fetchOne('SELECT node_id FROM page WHERE id = ?', [$other->id]);

        try {
            $container->get(PageStore::class)->save(new Page($other->id, $entry, [new PageTranslation('en', 'Collision', 'group')]), 1);
            self::fail('A page cannot take a group address.');
        } catch (Rejected $error) {
            self::assertSame('route_collision', $error->getMessage());
        }
        self::assertSame('references', $reader->published($other->id, 'en')?->path);
        self::assertSame($group, $paths->resolve('en', 'group')?->entryId);
    }

    /** @param array<array-key, mixed> $options */
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new ContentV4Kernel('test', true);
    }

    /** @param list<string> $locales */
    private function fixtureForLanguages(array $locales): DevelopmentFixture
    {
        $container = self::getContainer();
        $db = $container->get(Connection::class);
        $languages = new SiteLanguages($locales);
        $model = new ContentModel('v4');
        $clock = $container->get(Clock::class);
        $scope = $container->get(PageWriteScope::class);

        return new DevelopmentFixture(
            $db,
            $container->get(Trees::class),
            new DbalContentStore($db, $container->get(BlockStore::class), $model, $container->get('app.content.block_validator'), $languages, $clock, $scope, $container->get(MediaWriteLock::class)),
            new DbalPageStore($db, $container->get(PagePaths::class), $model, $languages, $clock, $scope),
            $model,
            $clock,
            'test',
            self::createStub(Seeder::class),
            $scope,
            $languages,
        );
    }
}
