<?php

declare(strict_types=1);

namespace App\Tests\Integration\Fixtures;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Blog\Domain\Post;
use App\Core\Blog\Domain\PostTranslation;
use App\Core\Content\Application\BaseContentSeed;
use App\Core\Content\Application\TrustedPageWriter;
use App\Core\Content\Domain\Block;
use App\Core\Fixtures\BlogDemo;
use App\Core\Fixtures\DemoSet;
use App\Core\Fixtures\FixtureSafety;
use App\Core\Fixtures\SetDemo;
use App\Core\Fixtures\V4BlogDemo;
use App\Core\Fixtures\V4SetDemo;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\SiteLanguages;
use App\Core\Shared\Presentation\Console\SeedCommand;
use App\Core\Site\Application\StructureEntries;
use App\Core\Site\Domain\NavigationEntry;
use App\Tests\Support\ContentV4Kernel;
use App\Tests\Support\SetCustomersContract;
use App\Tests\Support\StaffAccounts;
use App\Tests\Support\TableSnapshot;
use App\Tests\Support\WorkerStorage;
use Doctrine\DBAL\Connection;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\TestWith;
use Symfony\Component\Console\Tester\CommandTester;
use Symfony\Component\Filesystem\Filesystem;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Component\Uid\Uuid;

#[Group('content-v4')]
final class V4LoaderEdgesTest extends ApiTestCase
{
    use SetCustomersContract;
    use StaffAccounts;
    #[\Override] protected static ?bool $alwaysBootKernel = true;
    private string $directory = '';

    protected function tearDown(): void
    {
        if ('' !== $this->directory) {
            new Filesystem()->remove($this->directory);
        }
        unset($_SERVER['APP_LOCALES']);
        parent::tearDown();
        self::getClient(null);
        new \ReflectionMethod(ApiTestCase::class, 'getHttpClient')->invoke(null, null);
        gc_collect_cycles();
        gc_mem_caches();
    }

    public function testEditorDescendantsProtectSeededBlogAndHome(): void
    {
        $client = $this->client();
        $db = self::getContainer()->get(Connection::class);
        $blog = $client->request('GET', '/api/admin/pages/' . BaseContentSeed::BLOG)->toArray();
        $post = $this->editorPage($client, 'post', 'Editorial post', 'editorial-post', $blog['entryId']);
        self::getContainer()->get(TrustedPageWriter::class)->language($post['id'], 'en');
        $before = $client->request('GET', '/api/pages/en/blog/editorial-post')->toArray();
        $set = $this->set(['hideSeeded' => ['blog']]);
        self::assertSame('loaded', self::getContainer()->get(SetDemo::class)->loadSet($set, false));
        self::assertSame($before, $client->request('GET', '/api/pages/en/blog/editorial-post')->toArray());
        self::assertSame(200, $client->request('GET', '/api/pages/en/blog')->getStatusCode());
        self::assertSame(0, (int) $db->fetchOne('SELECT visible FROM navigation_entry WHERE id = ?', [$blog['entryId']]));

        $home = $client->request('GET', '/api/admin/pages/' . BaseContentSeed::HOME)->toArray();
        $this->editorPage($client, 'page', 'Home child', 'home-child', $home['entryId']);
        $before = $this->state($db);
        $this->refused(fn (): string => self::getContainer()->get(SetDemo::class)->loadSet($this->set(['home' => 'example']), true), ['Home child', 'Move the pages', 'nothing was changed'], ['Fix the cause']);
        self::assertSame($before, $this->state($db));

        $structure = self::getContainer()->get(StructureEntries::class);
        $group = Uuid::v7()->toRfc4122();
        $structure->run('nav:main', function () use ($structure, $group, $home): void {
            $structure->createEntry('nav:main', new NavigationEntry($group, ['en' => 'Home group'], 'group', ''), $home['entryId'], null);
        });
        $before = $this->state($db);
        $this->refused(fn (): string => self::getContainer()->get(SetDemo::class)->loadSet($this->set(['home' => 'example']), true), ['Home child', 'Home group', 'nothing was changed'], ['first: ;']);
        self::assertSame($before, $this->state($db));
        $this->refused(fn (): string => self::getContainer()->get(SetDemo::class)->loadSet($this->set(['hideSeeded' => ['home'], 'header' => [['id' => 'builtin', 'type' => 'builtin', 'value' => 'home', 'labels' => ['en' => 'Home']]]]), true), ['Home child', 'nothing was changed']);
        self::assertSame($before, $this->state($db));
    }

    public function testFiveLanguageImportKeepsAllSevenMediaTranslationsForSwitchBack(): void
    {
        $_SERVER['APP_LOCALES'] = '["de","en","fr","it","nl"]';
        $this->client();
        self::assertSame(['de', 'en', 'fr', 'it', 'nl'], self::getContainer()->get(SiteLanguages::class)->enabled());
        $this->set();
        $source = __DIR__ . '/../../../../fixtures/demo/web-agency/media/start.jpg';
        $target = $this->directory . '/edge/media/start.jpg';
        $files = new Filesystem();
        $files->copy($source, $target);
        $files->copy($source . '.json', $target . '.json');
        $set = $this->set(['contents' => [['id' => 'example', 'kind' => 'page', 'status' => 'published', 'daysAgo' => 0, 'image' => 'start']]]);
        $expected = json_decode($files->readFile($target . '.json'), true, flags: JSON_THROW_ON_ERROR)['metadata'];

        try {
            self::assertSame('loaded', self::getContainer()->get(SetDemo::class)->loadSet($set, false));
            $row = self::db()->fetchAssociative('SELECT id, alt, title, caption FROM media_asset WHERE asset_key = ?', [$set->mediaKey('example')]);
            self::assertIsArray($row);

            foreach (['alt', 'title', 'caption'] as $field) {
                self::assertCount(7, $expected[$field]);
                self::assertEquals($expected[$field], json_decode($row[$field], true, flags: JSON_THROW_ON_ERROR));
            }

            $_SERVER['APP_LOCALES'] = '["de","en","fr","it","nl","pl","es"]';
            self::db()->executeStatement('UPDATE settings SET locales = ?', [$_SERVER['APP_LOCALES']]);
            self::ensureKernelShutdown();
            $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
            self::signInAs($client, self::staff('switch-back@example.invalid'));
            self::assertCount(7, self::getContainer()->get(SiteLanguages::class)->enabled());
            $item = $client->request('GET', '/api/admin/media/' . $row['id'])->toArray();

            foreach (['alt', 'title', 'caption'] as $field) {
                self::assertEquals($expected[$field], $item[$field]);
            }
        } finally {
            foreach (self::db()->fetchFirstColumn('SELECT id FROM media_asset WHERE asset_key = ?', [$set->mediaKey('example')]) as $id) {
                $storage = WorkerStorage::media();
                $files->remove([$storage . '/private/' . $id, $storage . '/public/' . $id]);
            }
        }
    }

    /** A set picture without an alt text (#2598): the page goes public, the picture stays unreleased and the load says so. */
    public function testAPagePictureWithoutAnAltTextStaysUnreleasedAndThePageIsPublishedWithoutIt(): void
    {
        $client = $this->client();
        $this->set();
        $files = new Filesystem();
        // The picture without its sidecar, on a page whose `imageAlt` is empty.
        $files->copy(__DIR__ . '/../../../../fixtures/demo/web-agency/media/start.jpg', $this->directory . '/edge/media/start.jpg');
        $set = $this->set(['contents' => [['id' => 'example', 'kind' => 'page', 'status' => 'published', 'daysAgo' => 0, 'image' => 'start']]]);

        try {
            self::assertSame('loaded', self::getContainer()->get(SetDemo::class)->loadSet($set, false));
            $row = self::db()->fetchAssociative('SELECT id, alt, status, released_profile, public_name FROM media_asset WHERE asset_key = ?', [$set->mediaKey('example')]);
            self::assertIsArray($row);
            self::assertSame([[], 'ready', null, null], [array_filter(json_decode((string) $row['alt'], true, flags: JSON_THROW_ON_ERROR), static fn (mixed $text): bool => '' !== $text), $row['status'], $row['released_profile'], $row['public_name']]);
            self::assertContains('Media example has no alt text and was not released.', self::getContainer()->get(\App\Core\Fixtures\DemoSetReport::class)->notices('edge'));
            $page = $client->request('GET', '/api/pages/en/example');
            self::assertSame(200, $page->getStatusCode());
            self::assertStringNotContainsString((string) $row['id'], $page->getContent());
        } finally {
            foreach (self::db()->fetchFirstColumn('SELECT id FROM media_asset WHERE asset_key = ?', [$set->mediaKey('example')]) as $id) {
                $storage = __DIR__ . '/../../../var/media';
                $files->remove([$storage . '/private/' . $id, $storage . '/public/' . $id]);
            }
        }
    }

    public function testSevenLanguageSetLoadsOnFiveLanguageSiteAndSkipsEmptyPages(): void
    {
        $_SERVER['APP_LOCALES'] = '["en","de","fr","it","nl"]';
        $client = $this->client();
        $set = $this->set();
        $loader = self::getContainer()->get(SetDemo::class);
        self::assertSame('loaded', $loader->loadSet($set, false));

        foreach (['en', 'de', 'fr', 'it', 'nl'] as $locale) {
            self::assertSame(200, $client->request('GET', '/api/pages/' . $locale . '/example')->getStatusCode());
        }

        foreach (['es', 'pl'] as $locale) {
            self::assertSame(404, $client->request('GET', '/api/pages/' . $locale . '/example')->getStatusCode());
            $notices = self::getContainer()->get(V4SetDemo::class)->notices();
            self::assertCount(1, array_filter($notices, static fn (string $notice): bool => str_contains($notice, 'Language ' . $locale . ' ')));
        }
        self::assertSame(0, (int) self::getContainer()->get(Connection::class)->fetchOne("SELECT COUNT(*) FROM page_translation WHERE locale IN ('es','pl')"));
        $navigation = $client->request('GET', '/api/navigation')->toArray();
        $sitemap = $client->request('GET', '/api/sitemap')->toArray();

        foreach (['es', 'pl'] as $locale) {
            self::assertStringNotContainsString('/' . $locale . '/', json_encode([$navigation, $sitemap], JSON_THROW_ON_ERROR|JSON_UNESCAPED_SLASHES));
        }
        self::assertSame('unchanged', $loader->loadSet($set, false));

        // Parent texts deliberately omit French; the child keeps only languages its parent can address.
        foreach (['de', 'fr', 'it', 'nl', 'es', 'pl'] as $locale) {
            unlink($this->directory . '/edge/content/example.' . $locale . '.md');
        }
        $manifest = ['header' => [['id' => 'example', 'type' => 'page', 'content' => 'example', 'children' => [['id' => 'child', 'type' => 'page', 'content' => 'child']]]]];
        file_put_contents($this->directory . '/edge/content/child.fr.md', "---\n{\"title\":\"French child\",\"slug\":\"child\",\"excerpt\":\"\",\"imageAlt\":\"\"}\n---\nChild text");
        $manifest['contents'] = [['id' => 'example', 'kind' => 'page', 'status' => 'published', 'daysAgo' => 0], ['id' => 'child', 'kind' => 'page', 'status' => 'published', 'daysAgo' => 0]];
        $set = $this->set($manifest);
        self::assertSame('replaced', $loader->loadSet($set, true));
        self::assertStringContainsString('Page child was omitted', implode(' ', self::getContainer()->get(V4SetDemo::class)->notices()));
        self::assertSame(0, (int) self::getContainer()->get(Connection::class)->fetchOne("SELECT COUNT(*) FROM page_translation WHERE slug = 'child'"));
    }

    public function testNowPublicationAndInvalidBlockMessageAndLegacyReceipt(): void
    {
        $at = new \DateTimeImmutable('2031-03-04T10:00:00Z');
        $clock = self::createStub(Clock::class);
        $clock->method('now')->willReturnCallback(static function () use (&$at): \DateTimeImmutable {
            $at = $at->modify('+1 microsecond');

            return $at;
        });
        $client = $this->client($clock);
        $set = $this->set();
        $loader = self::getContainer()->get(SetDemo::class);
        self::assertSame('loaded', $loader->loadSet($set, false));
        self::assertSame(200, $client->request('GET', '/api/pages/en/example')->getStatusCode());
        $db = self::getContainer()->get(Connection::class);
        self::assertSame(0, (int) $db->fetchOne("SELECT COUNT(*) FROM page_language_state WHERE state = 'scheduled'"));
        file_put_contents($this->directory . '/edge/content/example.blocks.json', json_encode([['type' => 'text', 'translations' => ['en' => ['body' => str_repeat('x', 20001)]]]], JSON_THROW_ON_ERROR));
        $this->refused(fn (): string => $loader->loadSet(DemoSet::read($this->directory, 'edge'), true), ['example', 'en', 'body', 'too_long'], ['Fix the cause']);
        unlink($this->directory . '/edge/content/example.blocks.json');
        $db->executeStatement("DELETE FROM fixture_load WHERE id LIKE 'v4-%'");
        $before = $this->state($db);
        $this->refused(fn (): string => $loader->loadSet($set, false), ['Bring an environment to the content model v4']);
        self::assertSame($before, $this->state($db));
    }

    #[TestWith(['demo-edge-v1', true])]
    #[TestWith(['project-edge-v1', false])]
    public function testInventedCommentsComeWithADemoAndNeverWithTheSetOfAProject(string $receipt, bool $comments): void
    {
        $this->client();
        $set = $this->set(['receipt' => $receipt, 'contents' => [['id' => 'example', 'kind' => 'post', 'status' => 'published', 'daysAgo' => 3]], 'header' => []]);
        self::assertSame('loaded', self::getContainer()->get(SetDemo::class)->loadSet($set, false));
        $db = self::getContainer()->get(Connection::class);
        self::assertSame(1, (int) $db->fetchOne("SELECT COUNT(DISTINCT l.page_id) FROM page_language_state l JOIN page p ON p.id = l.page_id WHERE p.type = 'post' AND l.state = 'published'"));
        self::assertSame($comments, 0 < (int) $db->fetchOne('SELECT COUNT(*) FROM post_comment'));
    }

    public function testEmptyLanguageSetsAndMissingHomeRefuseBeforeWrites(): void
    {
        $_SERVER['APP_LOCALES'] = '["en","de","fr","it","nl"]';
        $this->client();
        $this->set();

        foreach (['en', 'de', 'fr', 'it', 'nl', 'es'] as $locale) {
            unlink($this->directory . '/edge/content/example.' . $locale . '.md');
        }
        $db = self::getContainer()->get(Connection::class);
        $before = $this->state($db);
        $loader = self::getContainer()->get(SetDemo::class);
        $this->refused(fn (): string => $loader->loadSet($this->set(), false), ['Set edge', 'no page with a remaining language', 'nothing was changed']);
        self::assertSame($before, $this->state($db));
        file_put_contents($this->directory . '/edge/content/child.en.md', "---\n{\"title\":\"Child\",\"slug\":\"child\",\"excerpt\":\"\",\"imageAlt\":\"\"}\n---\nChild text");
        $set = $this->set(['home' => 'example', 'contents' => [
            ['id' => 'example', 'kind' => 'page', 'status' => 'published', 'daysAgo' => 0],
            ['id' => 'child', 'kind' => 'page', 'status' => 'published', 'daysAgo' => 0],
        ]]);
        $this->refused(fn (): string => $loader->loadSet($set, false), ['home page example', 'no remaining language', 'nothing was changed']);
        self::assertSame($before, $this->state($db));
        self::assertSame('loaded', $loader->loadSet($this->set(['contents' => $set->contents]), false));
    }

    public function testOmittedSubtreesDoNotReportEnabledLanguagesAsSkipped(): void
    {
        $_SERVER['APP_LOCALES'] = '["en","de","fr","it","nl"]';
        $this->client();
        $set = $this->set(['header' => [
            ['id' => 'omitted', 'type' => 'group', 'labels' => ['pl' => 'Omitted group'], 'children' => [
                ['id' => 'omitted-home', 'type' => 'builtin', 'value' => 'home', 'labels' => ['en' => 'Home']],
            ]],
            ['id' => 'example', 'type' => 'page', 'content' => 'example'],
        ]]);
        self::assertSame('loaded', self::getContainer()->get(SetDemo::class)->loadSet($set, false));
        $notices = implode(' ', self::getContainer()->get(V4SetDemo::class)->notices());
        self::assertStringContainsString('Entry omitted-home was omitted', $notices);
        self::assertStringNotContainsString('Language en was skipped', $notices);
    }

    public function testRefusalsOutsideContentLoopsNameTheSetAndCollisionDetails(): void
    {
        $client = $this->client();
        $set = $this->set();
        $home = $client->request('GET', '/api/admin/pages/' . BaseContentSeed::HOME)->toArray();
        $this->editorPage($client, 'page', 'Occupied example', 'example', $home['entryId']);
        $db = self::getContainer()->get(Connection::class);
        $before = $this->state($db);
        $this->refused(fn (): string => self::getContainer()->get(SetDemo::class)->loadSet($set, false), ['address /en/example', 'Occupied example', 'nothing was changed']);
        self::assertSame($before, $this->state($db));
        file_put_contents($this->directory . '/edge/content/example.en.md', "---\n{\"title\":\"Example\",\"slug\":\"free-example\",\"excerpt\":\"\",\"imageAlt\":\"\"}\n---\nExample text");
        $set = DemoSet::read($this->directory, 'edge');
        $loader = self::getContainer()->get(V4SetDemo::class);
        $this->refused(fn (): string => $loader->load($set, false, static fn (DemoSet $input): array => [new Block(
            Uuid::v7()->toRfc4122(),
            'text',
            1,
            [],
            array_map(static fn (array $text): array => ['body' => $text['body']], $input->texts['example']),
        )], static function (): never {
            throw new Rejected(Rejection::RouteCollision, members: ['path' => '/en/occupied', 'pageTitle' => 'Handmade page']);
        }), ['set edge: route_collision', '/en/occupied', 'Handmade page'], ['set content example', '()']);
    }

    public function testBlogUsesSeedIdentityWithoutEnglishAndRefusesBeforeWrites(): void
    {
        $this->client();
        $c = self::getContainer();
        $c->get(Connection::class)->delete('page_translation', ['page_id' => BaseContentSeed::BLOG, 'locale' => 'en']);
        $id = Uuid::v7()->toRfc4122();
        $post = new Post($id, [], 'published', $c->get(Clock::class)->now());
        $c->get(V4BlogDemo::class)->load([['post' => $post, 'translations' => [new PostTranslation(Uuid::v7()->toRfc4122(), $id, 'de', 'Testbeitrag', 'testbeitrag', '', 'Text')]]]);
        $db = $c->get(Connection::class);
        self::assertSame(BaseContentSeed::BLOG, $db->fetchOne('SELECT p.id FROM page p JOIN tree_node n ON n.parent_id = p.node_id JOIN page child ON child.node_id = n.id WHERE child.id = ?', [$id]));
        $db->update('page', ['trashed' => true], ['id' => BaseContentSeed::BLOG], ['trashed' => \Doctrine\DBAL\Types\Types::BOOLEAN]);
        $before = $this->state($db);
        self::assertFalse($c->get(BlogDemo::class)->load(), 'A completed receipt wins even when Blog has changed.');
        self::assertSame($before, $this->state($db));
        $db->delete('fixture_load', ['id' => BlogDemo::RECEIPT]);
        $c->get(\Doctrine\ORM\EntityManagerInterface::class)->clear();
        $before = $this->state($db);
        $this->refused(fn (): bool => $c->get(BlogDemo::class)->load(), ['seeded Blog listing is trashed']);
        self::assertSame($before, $this->state($db));
        $db->update('page', ['trashed' => false], ['id' => BaseContentSeed::BLOG], ['trashed' => \Doctrine\DBAL\Types\Types::BOOLEAN]);
        $db->update('page_path', ['path' => 'renamed-blog', 'path_key' => hash('sha256', 'renamed-blog')], ['page_id' => BaseContentSeed::BLOG, 'path' => 'blog']);
        $before = $this->state($db);
        $this->refused(fn (): bool => $c->get(BlogDemo::class)->load(), ['no longer at blog', 'renamed']);
        self::assertSame($before, $this->state($db));
    }

    public function testOverwriteNamesForeignChildWhenItsParentEntryWasRemoved(): void
    {
        $client = $this->client();
        $c = self::getContainer();
        $set = $this->set();
        $loader = $c->get(SetDemo::class);
        self::assertSame('loaded', $loader->loadSet($set, false));
        $page = $client->request('GET', '/api/pages/en/example')->toArray();
        $parent = $client->request('GET', '/api/admin/pages/' . $page['id'])->toArray();
        $child = $this->editorPage($client, 'page', 'Handmade child', 'handmade', $parent['entryId']);
        $c->get(TrustedPageWriter::class)->language($child['id'], 'en');
        self::assertSame(200, $client->request('GET', '/api/pages/en/example/handmade')->getStatusCode());
        $set = $this->set(['header' => [['id' => 'replacement', 'type' => 'page', 'content' => 'example']]]);
        self::assertSame('replaced', $loader->loadSet($set, true));
        self::assertSame(200, $client->request('GET', '/api/pages/en/handmade')->getStatusCode());
        $db = $c->get(Connection::class);
        self::assertNull($db->fetchOne('SELECT parent_id FROM tree_node WHERE id = ?', [$child['entryId']]));
        $messages = implode(' ', $c->get(V4SetDemo::class)->notices());
        self::assertStringContainsString('Handmade child', $messages);
        self::assertStringContainsString($child['entryId'], $messages);
        self::assertStringContainsString('stays moved up', $messages);
    }

    /** Issue 2868: the check before the load asked without the overwrite, so customers that exchanged an address were not restored. */
    public function testTheCustomersOfASetSurviveStaffOverwriteAndPruning(): void
    {
        $this->client();
        $this->set();
        $loader = self::getContainer()->get(SetDemo::class);
        $this->assertTheCustomersOfASetSurviveStaffOverwriteAndPruning(
            $this->directory . '/edge/customers.json',
            fn (bool $overwrite): string => $loader->loadSet(DemoSet::read($this->directory, 'edge'), $overwrite),
            $this->set()->uuid(...),
        );
    }

    public function testSafetyCountsBothModelsAfterSwitch(): void
    {
        $this->client();
        $c = self::getContainer();
        $em = $c->get(\Doctrine\ORM\EntityManagerInterface::class);
        $id = Uuid::v7()->toRfc4122();
        $em->persist(new Post($id, []));
        $em->persist(new \App\Core\Site\Domain\ManagedPage(Uuid::v7()->toRfc4122(), Uuid::v7()->toRfc4122(), 'page', ['en' => 'Legacy page'], ['en' => ['slug' => 'legacy-page', 'automatic' => false]], $id));
        $em->flush();
        $safety = $c->get(FixtureSafety::class)->inspect();
        self::assertSame(1, $safety['counts']['blog_post']);
        self::assertSame(1, $safety['counts']['managed_page']);
        self::assertGreaterThan(0, $safety['counts']['page']);
        self::assertGreaterThan(0, $safety['counts']['content']);
        self::assertTrue($safety['backupRequired']);
    }

    /** @param array<array-key,mixed> $options */
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new ContentV4Kernel('test', true);
    }

    private function client(?Clock $clock = null): Client
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();

        if ($clock instanceof Clock) {
            self::getContainer()->set(Clock::class, $clock);
        }
        new CommandTester(self::getContainer()->get(SeedCommand::class))->execute([]);
        self::signInAs($client, self::staff('loader-edge@example.invalid'));

        return $client;
    }

    /** @return array<string,mixed> */
    private function editorPage(Client $client, string $type, string $title, string $slug, string $parent): array
    {
        $response = $client->request('POST', '/api/admin/pages', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['type' => $type, 'publishedAt' => 'post' === $type ? '2020-01-01T00:00:00Z' : null, 'entry' => ['root' => 'nav:main', 'parentId' => $parent], 'translations' => [['locale' => 'en', 'title' => $title, 'slug' => $slug, 'slugAutomatic' => false]], 'contents' => [['new' => ['type' => 'section', 'name' => $title, 'blocks' => [['type' => 'text', 'translations' => ['en' => ['body' => 'Editorial text']]]]]]]]]);
        self::assertSame(201, $response->getStatusCode(), $response->getContent(false));

        return $response->toArray();
    }

    /** @param array<string,mixed> $overrides */
    private function set(array $overrides = []): DemoSet
    {
        if ('' === $this->directory) {
            $this->directory = __DIR__ . '/../../../var/loader-edge-' . bin2hex(random_bytes(4));
            mkdir($this->directory . '/edge/content', 0700, true);

            foreach (['en', 'de', 'fr', 'it', 'nl', 'es', 'pl'] as $locale) {
                file_put_contents($this->directory . '/edge/content/example.' . $locale . '.md', "---\n{\"title\":\"Example\",\"slug\":\"example\",\"excerpt\":\"\",\"imageAlt\":\"\"}\n---\nExample text");
            }
        }
        $manifest = ['name' => 'edge', 'receipt' => 'demo-edge-v1', 'contents' => [['id' => 'example', 'kind' => 'page', 'status' => 'published', 'daysAgo' => 0]], 'header' => [['id' => 'example', 'type' => 'page', 'content' => 'example']], 'footer' => [], 'home' => null, 'hideSeeded' => []];
        file_put_contents($this->directory . '/edge/set.json', json_encode(array_replace($manifest, $overrides), JSON_THROW_ON_ERROR));

        return DemoSet::read($this->directory, 'edge');
    }

    /** @return array<string,list<array<string,mixed>>> */
    private function state(Connection $db): array
    {
        $state = [];

        foreach (['page', 'content', 'page_translation', 'page_path', 'page_language_state', 'tree_node', 'navigation_entry', 'fixture_load', 'blog_term'] as $table) {
            $state[$table] = TableSnapshot::table($db, $table);
        }

        return $state;
    }

    /** @param callable():mixed $work
     * @param list<string> $contains
     * @param list<string> $excludes */
    private function refused(callable $work, array $contains, array $excludes = []): void
    {
        try {
            $work();
            self::fail('The import must be refused.');
        } catch (\RuntimeException $error) {
            foreach ($contains as $text) {
                self::assertStringContainsString($text, $error->getMessage());
            }

            foreach ($excludes as $text) {
                self::assertStringNotContainsString($text, $error->getMessage());
            }
        }
    }
}
