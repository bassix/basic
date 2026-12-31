<?php

declare(strict_types=1);

namespace App\Tests\Integration\Fixtures;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Content\Application\PageStructure;
use App\Core\Content\Application\PostDiscovery;
use App\Core\Content\Application\PostReads;
use App\Core\Content\Application\TrustedPageWriter;
use App\Core\Fixtures\DemoSet;
use App\Core\Fixtures\SetDemo;
use App\Core\Fixtures\V4SetDemo;
use App\Core\Fixtures\V4SetRecords;
use App\Core\Media\Domain\MediaAsset;
use App\Core\Shared\Presentation\Console\SeedCommand;
use App\Core\Site\Application\ReadNavigation;
use App\Tests\Support\ContentV4Kernel;
use App\Tests\Support\FixtureMedia;
use App\Tests\Support\SampleRows;
use App\Tests\Support\StaffAccounts;
use Doctrine\DBAL\Connection;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\Console\Tester\CommandTester;
use Symfony\Component\HttpKernel\KernelInterface;

/** Real v4 imports asserted against the package's own files. */
#[Group('content-v4')]
final class V4WebAgencyTest extends ApiTestCase
{
    use SampleRows;
    use FixtureMedia;
    use StaffAccounts;
    #[\Override] protected static ?bool $alwaysBootKernel = true;

    protected function tearDown(): void
    {
        self::getContainer()->get(EntityManagerInterface::class)->clear();
        parent::tearDown();
        // API Platform retains its assertion client in addition to Symfony's BrowserKit client.
        self::getClient(null);
        new \ReflectionMethod(ApiTestCase::class, 'getHttpClient')->invoke(null, null);
        gc_collect_cycles();
        gc_mem_caches();
    }

    public function testNoActivitySkipsConversationsAndKeepsExistingCommentsOnOverwrite(): void
    {
        $this->assertFixtureMedia();
        $container = self::getContainer();
        self::assertSame(0, new CommandTester($container->get(SeedCommand::class))->execute([]));
        $loader = $container->get(SetDemo::class);
        $db = $container->get(Connection::class);
        self::assertSame('loaded', $loader->load('web-agency', false, noActivity: true));
        self::assertSame([], $db->fetchFirstColumn('SELECT id FROM post_comment'));

        $post = $db->fetchOne("SELECT id FROM page WHERE type = 'post' ORDER BY id LIMIT 1");
        self::assertIsString($post);
        self::sample($db, 'post_comment', [
            'post_id'    => $post, 'locale' => 'en', 'author_kind' => 'guest', 'parent_id' => null,
            'account_id' => null, 'status' => 'pending', 'message' => 'A reader response',
        ]);
        $before = $db->fetchAllAssociative('SELECT * FROM post_comment');
        self::assertCount(1, $before);
        self::assertSame('replaced', $loader->load('web-agency', true, noActivity: true));
        self::assertSame($before, $db->fetchAllAssociative('SELECT * FROM post_comment'));

        $set = DemoSet::read(__DIR__ . '/../../../../fixtures/demo', 'web-agency', noActivity: true);
        $ownership = $container->get(V4SetRecords::class);
        $records = $ownership->read($set);
        $contents = array_values(array_filter($set->contents, static fn (array $row): bool => $post !== $records[$ownership->key($set, 'p', $row['id'])]));
        self::assertCount(\count($set->contents) - 1, $contents);
        $receipts = $db->fetchFirstColumn('SELECT id FROM fixture_load ORDER BY id');

        $withoutPost = \Closure::bind(static fn (): DemoSet => clone ($set, ['contents' => $contents]), null, DemoSet::class);
        self::assertNotNull($withoutPost);

        try {
            $loader->loadSet($withoutPost(), true);
            self::fail('Expected refusal before pruning.');
        } catch (\RuntimeException $error) {
            self::assertStringContainsString('post with comments', $error->getMessage());
        }

        self::assertSame($receipts, $db->fetchFirstColumn('SELECT id FROM fixture_load ORDER BY id'));
        self::assertSame('post', $db->fetchOne('SELECT type FROM page WHERE id = ?', [$post]));
        self::assertSame($before, $db->fetchAllAssociative('SELECT * FROM post_comment'));

        $container->get(TrustedPageWriter::class)->remove($post);
        self::assertContains($post, $ownership->read($set));
        self::assertSame('replaced', $loader->loadSet($withoutPost(), true));
        self::assertNotContains($post, $ownership->read($set));
        self::assertFalse($db->fetchOne('SELECT type FROM page WHERE id = ?', [$post]));
        self::assertSame($before, $db->fetchAllAssociative('SELECT * FROM post_comment'));
    }

    public function testTheWholePackageHasTheSamePublicMeaning(): void
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();
        $this->assertFixtureMedia();
        $c = self::getContainer();
        new CommandTester($c->get(SeedCommand::class))->execute([]);
        $settings = $c->get(\App\Core\Site\Application\SiteRepository::class)->settings();
        self::assertInstanceOf(\App\Core\Site\Domain\Settings::class, $settings);
        self::assertFalse($settings->cookieNoticeEnabled, 'The base seed has no demo cookie notice.');
        $set = DemoSet::read(__DIR__ . '/../../../../fixtures/demo', 'web-agency');
        $start = microtime(true);
        self::assertSame('loaded', $c->get(SetDemo::class)->loadSet($set, false));
        $commentCoverage = $c->get(Connection::class)->fetchAllAssociative(
            'SELECT p.id,s.locale,COUNT(c.id) AS comments FROM page p'
            . " JOIN page_language_state s ON s.page_id = p.id AND s.state = 'published'"
            . " LEFT JOIN post_comment c ON c.post_id = p.id AND c.locale = s.locale AND c.status = 'approved'"
            . " WHERE p.type = 'post' GROUP BY p.id,s.locale",
        );
        self::assertNotEmpty($commentCoverage);

        foreach ($commentCoverage as $coverage) {
            self::assertSame(3, (int) $coverage['comments'], 'Every published set post language has its conversation.');
        }
        fwrite(STDOUT, sprintf("\nWEB_AGENCY_V4_LOAD %.3fs\n", microtime(true) - $start));
        self::assertSame(64, (int) $c->get(Connection::class)->fetchOne('SELECT COUNT(*) FROM customer'), 'The command of the set brings the customers of the agency (issue 2868).');
        self::assertSame([], $c->get(V4SetDemo::class)->notices());
        $loadedSettings = $c->get(\App\Core\Site\Application\SiteRepository::class)->settings();
        self::assertInstanceOf(\App\Core\Site\Domain\Settings::class, $loadedSettings);
        self::assertTrue($loadedSettings->cookieNoticeEnabled, 'The explicit demo set enables the real notice.');
        $records = $c->get(V4SetRecords::class);
        $ids = $records->read($set);
        $paths = $c->get(PageStructure::class)->paths(false);
        $posts = $c->get(PostReads::class);
        $discovery = $c->get(PostDiscovery::class);
        $sitemap = array_column($discovery->sitemap(), 'path');
        self::assertCount(7, $set->texts['leistungen']);

        foreach ($set->contents as $row) {
            $id = $ids[$records->key($set, 'p', $row['id'])];

            foreach ($set->texts[$row['id']] as $locale => $text) {
                $response = $client->request('GET', '/api/pages' . $paths[$id][$locale]);
                self::assertSame('published' === $row['status'] ? 200 : 404, $response->getStatusCode(), $row['id'] . ' ' . $locale . ': ' . $response->getContent(false));

                if ('published' === $row['status']) {
                    $page = $response->toArray();
                    self::assertSame($text['title'], $page['title']);

                    if ('leistungen' === $row['id']) {
                        self::assertArrayHasKey('eyebrow', $text);

                        if (!array_key_exists('eyebrow', $text)) {
                            self::fail('The Services translation must include an eyebrow.');
                        }

                        self::assertNotEmpty($text['eyebrow']);
                        self::assertSame($text['eyebrow'], $page['eyebrow']);
                    }
                    self::assertContains($paths[$id][$locale], $sitemap);
                    self::assertStringNotContainsString('{{media:', json_encode($page, JSON_THROW_ON_ERROR));
                    self::assertStringNotContainsString('{{document:', json_encode($page, JSON_THROW_ON_ERROR));

                    if ('bausteine' === $row['id']) {
                        $blocks = array_merge(...array_column($page['contents'], 'blocks'));
                        $embed = array_find($blocks, static fn (array $block): bool => 'embed' === $block['type']);
                        self::assertNotNull($embed);
                        self::assertSame('https://www.youtube-nocookie.com/embed/aqz-KE-bpKQ', $embed['fields']['url']);
                        self::assertSame($set->blocks['bausteine'][7]['translations'][$locale]['title'], $embed['fields']['title']);
                    }

                    if ('post' === $row['kind']) {
                        $html = '';

                        foreach ($page['contents'] as $content) {
                            foreach ($content['blocks'] as $block) {
                                $html .= $block['fields']['body']['html'] ?? '';
                            }
                        }
                        $images = preg_match_all('/"id"\s*:\s*"\{\{media:[a-z0-9-]+\}\}"/', $text['body']);
                        self::assertNotFalse($images);
                        self::assertSame($images, substr_count($html, '<img '), 'Inline pictures and galleries survive the text-block mapping.');
                    }
                }
            }
        }
        $navigation = $c->get(ReadNavigation::class);
        $this->assertNodes($set, $set->header, $navigation->publicView()['items'], $paths, $ids);
        $this->assertNodes($set, $set->footer, $navigation->publicView('nav:footer')['items'], $paths, $ids);

        foreach ($set->header as $node) {
            if ('blog' !== $node['id']) {
                continue;
            }
            $eyebrows = $node['eyebrow'] ?? null;
            self::assertIsArray($eyebrows);
            self::assertCount(7, $eyebrows);
            $listingId = $ids[$records->key($set, 'p', 'listing:blog')];

            foreach ($eyebrows as $locale => $eyebrow) {
                self::assertIsString($eyebrow);
                self::assertNotEmpty($eyebrow);
                $page = $client->request('GET', '/api/pages' . $paths[$listingId][$locale])->toArray();
                self::assertSame($eyebrow, $page['eyebrow']);
            }
        }

        $home = $set->home;
        self::assertNotNull($home);
        self::assertEqualsCanonicalizing(\App\Core\Blog\Domain\BlogContent::LOCALES, $set->locales($home), 'Every language has its own start page.');
        self::assertEquals($paths[$ids[$records->key($set, 'p', 'listing:blog')]], $client->request('GET', '/api/site')->toArray()['blog']['paths'], 'The Blog comes before the developer corner.');

        foreach ($set->locales($home) as $locale) {
            self::assertSame($set->texts[$home][$locale]['title'], $client->request('GET', '/api/pages/' . $locale)->toArray()['title']);
            $feed = $discovery->feed($locale);
            $published = array_values(array_filter($set->contents, static fn (array $row): bool => 'post' === $row['kind'] && 'published' === $row['status']));
            self::assertCount(count($published), $feed['items']);

            foreach (['categories' => 'category', 'tags' => 'tag'] as $collection => $kind) {
                $terms = array_column($posts->terms($locale, $kind), 'count', 'id');

                foreach (array_keys($set->terms[$collection]) as $key) {
                    self::assertSame(count(array_filter($published, static fn (array $row): bool => in_array($key, $row[$collection], true))), $terms[$set->uuid('term', $collection . ':' . $key)]);
                }
            }
        }
        self::signInAs($client, self::staff('full-v4-set@example.invalid'));
        self::assertGreaterThan(0, $client->request('GET', '/api/admin/contents?search=Website')->toArray()['total']);
        self::assertSame(0, (int) $c->get(Connection::class)->fetchOne('SELECT COUNT(*) FROM blog_post'));

        foreach ($c->get(Connection::class)->fetchFirstColumn('SELECT id FROM fixture_load') as $receipt) {
            self::assertLessThanOrEqual(64, strlen((string) $receipt));
        }
        self::assertSame('unchanged', $c->get(SetDemo::class)->loadSet($set, false));

        // A link to a document is stored by its id (#2598): a renamed archive is on the page under its new name, and
        // the stored blocks stay as they were.
        $em = $c->get(EntityManagerInterface::class);
        $archive = $em->getRepository(MediaAsset::class)->findOneBy(['key' => $set->mediaKey('headless-example')]);
        self::assertInstanceOf(MediaAsset::class, $archive);
        $id = $records->read($set)[$records->key($set, 'p', 'developer-1')];
        $stored = static fn (): string => json_encode(array_map(
            $c->get(\App\Core\Content\Application\Blocks\BlockStore::class)->find(...),
            $c->get(Connection::class)->fetchFirstColumn('SELECT content_id FROM page_content WHERE page_id = ? ORDER BY content_id', [$id]),
        ), JSON_THROW_ON_ERROR);
        $before = $stored();
        self::assertStringContainsString('media:' . $archive->id, $before);
        $archive->name('renamed-archive');
        $em->flush();
        self::assertStringContainsString('renamed-archive.tgz', json_encode($client->request('GET', '/api/pages' . $paths[$id]['en'])->toArray(), JSON_THROW_ON_ERROR));
        self::assertSame($before, $stored());
    }

    /** @param array<array-key,mixed> $options */
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new ContentV4Kernel('test', true);
    }

    /** @param list<array<string,mixed>> $nodes
     * @param list<array<string,mixed>> $actual
     * @param array<string,array<string,string>> $paths
     * @param array<string,string> $ids */
    private function assertNodes(DemoSet $set, array $nodes, array $actual, array $paths, array $ids): void
    {
        $records = self::getContainer()->get(V4SetRecords::class);
        $expected = [];

        foreach ($nodes as $node) {
            if ('builtin' === $node['type'] && 'home' === $node['value'] && null !== $set->home) {
                continue;
            }

            if (false === ($node['visible'] ?? true)) {
                continue;
            }
            $expected[] = $node;
        }
        // The base seed's Contact remains last in the main root.
        self::assertGreaterThanOrEqual(count($expected), count($actual));

        foreach ($expected as $index => $node) {
            $item = $actual[$index];
            $key = 'page' === $node['type'] ? (string) $node['content'] : 'listing:' . $node['id'];
            $id = $ids[$records->key($set, 'p', $key)] ?? null;

            foreach ($node['labels'] ?? [] as $locale => $label) {
                self::assertSame($label, $item['labels'][$locale]);
            }

            if (is_string($id)) {
                self::assertEquals($paths[$id], $item['paths']);
            }

            if ('listing' === $node['type']) {
                $section = $node['section'] ?? $node['listing'] ?? 'news';
                $members = array_values(array_filter($set->contents, static fn (array $row): bool => 'post' === $row['kind'] && $section === $row['listing'] && 'published' === $row['status']));
                usort($members, static fn (array $a, array $b): int => $a['daysAgo'] <=> $b['daysAgo']);

                foreach (\App\Core\Blog\Domain\BlogContent::LOCALES as $locale) {
                    if (!isset($node['labels'][$locale])) {
                        continue;
                    }
                    $read = self::getContainer()->get(PostReads::class)->posts($locale, listing: $id);
                    self::assertSame(array_map(static fn (array $row): string => $set->texts[$row['id']][$locale]['title'], $members), array_column($read['items'], 'title'));
                }
            } else {
                $this->assertNodes($set, $node['children'] ?? [], $item['children'], $paths, $ids);
            }
        }
    }
}
