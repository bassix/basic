<?php

declare(strict_types=1);

namespace App\Tests\Functional\Site;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\StaffAccounts;
use Doctrine\DBAL\Connection;
use PHPUnit\Framework\Attributes\Group;

/**
 * #936 package 1 end to end: blocks are written with the content of a Page (the existing editor path), read back by the
 * admin and published through `GET /api/pages/{locale}/{path}` next to `bodyHtml` (decision 10). The canaries of R-32-66:
 * markup and unsafe links in any text field never reach the public JSON; an unknown type is refused, not rendered.
 */
#[Group('critical')]
final class PageBlocksApiTest extends ApiTestCase
{
    use StaffAccounts;

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    public function testPipeTablesKeepTheSameHtmlInTheEditorPreviewAndPublishedTextBlock(): void
    {
        $client = $this->admin();

        // Shared with the Angular public-page and editor specs: these are actual renderer outputs, not hand-written table markup.
        /** @var list<array{name: string, markdown: string, html: string}> $tables */
        $tables = json_decode((string) file_get_contents(__DIR__ . '/../../../../frontend/libs/core/testing/markdown-tables.json'), true, 512, \JSON_THROW_ON_ERROR);

        foreach ($tables as $table) {
            $blocks = [['type' => 'text', 'translations' => ['en' => ['body' => $table['markdown']]]]];
            $preview = $client->request('POST', '/api/admin/blog/blocks-preview', ['json' => ['locale' => 'en', 'blocks' => $blocks]])->toArray();
            self::assertSame(['html' => $table['html']], $preview['blocks'][0]['fields']['body'], $table['name']);
            $saved = $this->savePage($client, $blocks);
            $admin = $client->request('GET', '/api/admin/blog/posts/' . $saved['contentId'])->toArray();
            self::assertSame($table['markdown'], $admin['blocks'][0]['translations']['en']['body']);
            self::assertSame(200, $client->request('POST', '/api/admin/blog/posts/' . $saved['contentId'] . '/publish', ['json' => new \stdClass()])->getStatusCode());
            $public = $client->request('GET', '/api/pages/en/' . $saved['slug'])->toArray()['content'];
            self::assertSame(['html' => $table['html']], $public['blocks'][0]['fields']['body'], $table['name']);
            self::assertSame('', $public['bodyHtml'], 'A new Page stores Markdown in text.body, not the legacy post body.');
        }
    }

    public function testBlocksAreWrittenReadAndPublishedThroughAPositiveAllowlist(): void
    {
        $client = $this->admin();
        $blocks = [
            ['type' => 'text', 'translations' => ['en' => ['body' => "## Welcome\n\n<script>alert(1)</script>\n\n[x](javascript:alert(1)) [y](//evil.example) [ok](/en/contact)"], 'de' => ['body' => 'Willkommen']]],
            ['type' => 'x-demo', 'shared' => ['more' => 'https://example.org/more', 'variant' => 'dark'], 'translations' => ['en' => ['heading' => '<img src=x onerror=alert(1)>', 'intro' => 'Intro **bold**', 'cards' => [['title' => 'One', 'href' => '/en/one']]]], 'omittedIn' => ['de']],
        ];
        $saved = $this->savePage($client, $blocks);
        $content = $client->request('GET', '/api/admin/blog/posts/' . $saved['contentId'])->toArray();
        self::assertSame(['text', 'x-demo'], array_column($content['blocks'], 'type'));
        self::assertFalse($content['blocks'][0]['unavailable']);
        self::assertSame(200, $client->request('POST', '/api/admin/blog/posts/' . $saved['contentId'] . '/publish', ['json' => new \stdClass()])->getStatusCode());

        $en = $client->request('GET', '/api/pages/en/' . $saved['slug']);
        self::assertSame(200, $en->getStatusCode(), $en->getContent(false));
        $public = $en->toArray()['content'];
        self::assertArrayHasKey('bodyHtml', $public, 'bodyHtml stays next to blocks for one release.');
        self::assertCount(2, $public['blocks']);
        self::assertSame(['id', 'type', 'variant', 'fields'], array_keys($public['blocks'][1]));
        self::assertSame('dark', $public['blocks'][1]['variant']);
        self::assertSame(['heading', 'intro', 'more', 'flyer', 'width', 'motion', 'categories', 'cards'], array_keys($public['blocks'][1]['fields']));
        $json = json_encode($public['blocks'], \JSON_THROW_ON_ERROR);

        foreach (['<script', 'javascript:', 'href=\"//evil', 'bodyMarkdown', 'omittedIn', 'translations', 'unavailable'] as $leak) {
            self::assertStringNotContainsString($leak, $json);
        }
        self::assertStringContainsString('href="/en/contact"', $public['blocks'][0]['fields']['body']['html']);
        self::assertSame('<img src=x onerror=alert(1)>', $public['blocks'][1]['fields']['heading'], 'A plain field is data, not markup: it is a JSON string that the component interpolates (escaped).');

        $de = $client->request('GET', '/api/pages/de/' . $saved['slugDe'])->toArray()['content'];
        self::assertSame(['text'], array_column($de['blocks'], 'type'), 'A block omitted in a language is absent there only.');
    }

    public function testAPageWithNeitherBlocksNorBodyIsRefusedAtTheBlockList(): void
    {
        $client = $this->admin();
        $saved = $this->savePage($client, [['type' => 'text', 'translations' => ['en' => ['body' => 'Keep']]]]);
        $url = '/api/admin/blog/posts/' . $saved['contentId'];
        $current = $client->request('GET', $url)->toArray();
        $response = $client->request('PUT', $url, ['json' => $this->update($current, [])]);
        self::assertSame(422, $response->getStatusCode());
        self::assertContains(['field' => 'blocks', 'code' => 'required'], $response->toArray(false)['violations'] ?? []);
        self::assertCount(1, $client->request('GET', $url)->toArray()['blocks']);
    }

    public function testTheCoreTypesRefuseUnsafeLinksAndForeignEmbedsAtWriteTime(): void
    {
        $client = $this->admin();
        $saved = $this->savePage($client, [['type' => 'text', 'translations' => ['en' => ['body' => 'Keep']]]]);
        $url = '/api/admin/blog/posts/' . $saved['contentId'];
        $current = $client->request('GET', $url)->toArray();
        $cta = static fn (string $href): array => ['type' => 'cta', 'translations' => ['en' => ['heading' => 'H', 'label' => 'Go', 'href' => $href]]];
        $embed = static fn (string $address): array => ['type' => 'embed', 'shared' => ['url' => $address], 'translations' => ['en' => ['title' => 'Film']]];

        foreach ([[$cta('javascript:alert(1)'), 'invalid_link'], [$cta('//evil.example'), 'invalid_link'], [$embed('https://evil.example/embed/abcdefghijk'), 'invalid_embed'], [$embed('http://www.youtube-nocookie.com/embed/abcdefghijk'), 'invalid_embed'], [$embed('https://www.youtube-nocookie.com/embed/abcdefghijk?autoplay=1'), 'invalid_embed']] as [$block, $code]) {
            $response = $client->request('PUT', $url, ['json' => $this->update($current, [$block])]);
            self::assertSame(422, $response->getStatusCode(), $response->getContent(false));
            self::assertSame($code, $response->toArray(false)['violations'][0]['code'] ?? null);
        }
        $ok = $client->request('PUT', $url, ['json' => $this->update($current, [$cta('/en/contact'), $embed('https://player.vimeo.com/video/123456')])]);
        self::assertSame(200, $ok->getStatusCode(), $ok->getContent(false));
        self::assertSame(['cta', 'embed'], array_column($client->request('GET', $url)->toArray()['blocks'], 'type'));
    }

    public function testRefusalsLeaveTheStoredSetUntouchedAndOmittedBlocksMeanUnchanged(): void
    {
        $client = $this->admin();
        $saved = $this->savePage($client, [['type' => 'text', 'translations' => ['en' => ['body' => 'Keep']]]]);
        $url = '/api/admin/blog/posts/' . $saved['contentId'];
        $current = $client->request('GET', $url)->toArray();

        foreach ([[['type' => 'script']], [['type' => 'x-demo', 'shared' => ['more' => 'javascript:alert(1)'], 'translations' => ['en' => ['heading' => 'x']]]]] as $bad) {
            $response = $client->request('PUT', $url, ['json' => $this->update($current, $bad)]);
            self::assertSame(422, $response->getStatusCode(), $response->getContent(false));
        }
        self::assertSame($current['blocks'], $client->request('GET', $url)->toArray()['blocks']);

        $kept = $client->request('PUT', $url, ['json' => $this->update($current, null)]);
        self::assertSame(200, $kept->getStatusCode(), $kept->getContent(false));
        self::assertSame($current['blocks'], $kept->toArray()['blocks']);
        self::assertContains(self::createClient()->request('PUT', $url, ['headers' => ['Origin' => 'http://localhost'], 'json' => []])->getStatusCode(), [401, 403]);
    }

    /** R-32-53: the admin preview shows unsaved blocks as the public site would, per language, and stores nothing. */
    public function testTheBlockPreviewProjectsUnsavedBlocksPerLanguageAndRefusesWhatASaveRefuses(): void
    {
        $client = $this->admin();
        $cta = ['type' => 'cta', 'shared' => ['variant' => 'primary'], 'translations' => ['en' => ['heading' => 'Talk', 'label' => 'Go', 'href' => '/en/contact'], 'de' => ['heading' => 'Reden', 'label' => 'Los', 'href' => '/de/kontakt']]];
        $before = self::getContainer()->get(Connection::class)->fetchOne('SELECT COUNT(*) FROM blog_post');

        foreach (['en' => '/en/contact', 'de' => '/de/kontakt'] as $locale => $href) {
            $response = $client->request('POST', '/api/admin/blog/blocks-preview', ['json' => ['locale' => $locale, 'blocks' => [$cta]]]);
            self::assertSame(200, $response->getStatusCode(), $response->getContent(false));
            $blocks = $response->toArray()['blocks'];
            self::assertSame(['cta'], array_column($blocks, 'type'));
            self::assertSame($href, $blocks[0]['fields']['href']);
            self::assertStringContainsString('no-store', $response->getHeaders()['cache-control'][0]);
        }
        self::assertSame(['blocks' => []], $client->request('POST', '/api/admin/blog/blocks-preview', ['json' => ['locale' => 'en', 'blocks' => []]])->toArray());

        $bad = $client->request('POST', '/api/admin/blog/blocks-preview', ['json' => ['locale' => 'en', 'blocks' => [['type' => 'cta', 'translations' => ['en' => ['heading' => 'H', 'label' => 'Go', 'href' => 'javascript:alert(1)']]]]]]);
        self::assertSame(422, $bad->getStatusCode());
        self::assertContains(['field' => 'blocks.0.translations.en.href', 'code' => 'invalid_link'], $bad->toArray(false)['violations'] ?? []);

        foreach ([['locale' => 'xx', 'blocks' => []], ['locale' => 'en'], ['locale' => 'en', 'blocks' => [], 'operator' => 'PRIVATE-CANARY']] as $invalid) {
            self::assertSame(422, $client->request('POST', '/api/admin/blog/blocks-preview', ['json' => $invalid])->getStatusCode());
        }
        self::assertSame(401, self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Origin' => 'http://localhost']])->request('POST', '/api/admin/blog/blocks-preview', ['json' => ['locale' => 'en', 'blocks' => []]])->getStatusCode());

        // R-32-64: the budget of the account is spent first; once it is gone every call is 429 with a wait time
        $status = 200;

        for ($i = 0; $i < 20 && 429 !== $status; ++$i) {
            $limited = $client->request('POST', '/api/admin/blog/blocks-preview', ['json' => ['locale' => 'en', 'blocks' => []]]);
            $status = $limited->getStatusCode();
        }
        self::assertSame(429, $status, 'The preview endpoint is rate limited.');
        self::assertGreaterThan(0, (int) ($limited->getHeaders(false)['retry-after'][0] ?? 0));
        self::assertSame($before, self::getContainer()->get(Connection::class)->fetchOne('SELECT COUNT(*) FROM blog_post'));
    }

    public function testExternalLinkFieldsRejectNonHttpsWithoutChangingStoredBlocks(): void
    {
        $client = $this->admin();
        $saved = $this->savePage($client, [['type' => 'x-external', 'shared' => ['source' => 'https://example.org/source', 'optional' => '']]]);
        $url = '/api/admin/blog/posts/' . $saved['contentId'];

        foreach (['https://example.org/source', 'HTTPS://example.org/source'] as $href) {
            $current = $client->request('GET', $url)->toArray();
            $response = $client->request('PUT', $url, ['json' => $this->update($current, [['type' => 'x-external', 'shared' => ['source' => $href, 'optional' => '']]])]);
            self::assertSame(200, $response->getStatusCode(), $response->getContent(false));
            self::assertSame($href, $response->toArray()['blocks'][0]['shared']['source']);
            self::assertArrayNotHasKey('optional', $response->toArray()['blocks'][0]['shared']);
        }
        $current = $client->request('GET', $url)->toArray();

        foreach (['/path', 'http://example.org', 'javascript:alert(1)', ''] as $href) {
            $response = $client->request('PUT', $url, ['json' => $this->update($current, [['type' => 'x-external', 'shared' => ['source' => $href]]])]);
            self::assertSame(422, $response->getStatusCode(), $response->getContent(false));
            self::assertContains(['field' => 'blocks.0.shared.source', 'code' => '' === $href ? 'required' : 'invalid_link'], $response->toArray(false)['violations'] ?? []);
            self::assertSame($current['blocks'], $client->request('GET', $url)->toArray()['blocks']);
        }
    }

    /** @param list<array<string, mixed>> $blocks
     * @return array{contentId: string, slug: string, slugDe: string} */
    private function savePage(Client $client, array $blocks): array
    {
        $suffix = 'x' . bin2hex(random_bytes(4)); // digits alone could read as a telephone number
        $state = $client->request('GET', '/api/admin/pages')->toArray();
        $content = ['status' => 'draft', 'publishedAt' => null, 'categoryIds' => [], 'tagIds' => [], 'teaserMediaId' => null, 'blocks' => $blocks, 'translations' => [
            ['locale' => 'en', 'title' => 'Blocks ' . $suffix, 'slug' => 'blocks-' . $suffix, 'excerpt' => 'Teaser', 'bodyMarkdown' => ''],
            ['locale' => 'de', 'title' => 'Bloecke ' . $suffix, 'slug' => 'bloecke-' . $suffix, 'excerpt' => 'Teaser', 'bodyMarkdown' => ''],
        ]];
        $slugs = ['en' => ['slug' => 'blocks-' . $suffix, 'automatic' => false], 'de' => ['slug' => 'bloecke-' . $suffix, 'automatic' => false]];
        $body = ['revision' => $state['revision'], 'routesRevision' => $state['routesRevision'], 'kind' => 'page', 'labels' => ['en' => 'Blocks ' . $suffix, 'de' => 'Bloecke ' . $suffix], 'parentId' => null, 'visible' => true, 'newTab' => false, 'page' => ['slugs' => $slugs, 'members' => [], 'published' => true, 'listing' => 'blog'], 'content' => $content];
        $response = $client->request('POST', '/api/admin/pages', ['json' => $body]);
        self::assertSame(200, $response->getStatusCode(), $response->getContent(false));
        $page = array_find($response->toArray()['pages'], static fn (array $p): bool => ($p['slugs']['en']['slug'] ?? '') === 'blocks-' . $suffix);

        return ['contentId' => $page['contentId'], 'slug' => 'blocks-' . $suffix, 'slugDe' => 'bloecke-' . $suffix];
    }

    /** @param array<string, mixed> $current
     * @param list<array<string, mixed>>|null $blocks
     *
     * @return array<string, mixed> */
    private function update(array $current, ?array $blocks): array
    {
        $body = ['status' => $current['status'], 'version' => $current['version'], 'categoryIds' => $current['categoryIds'], 'translations' => $current['translations']];

        return null === $blocks ? $body : $body + ['blocks' => $blocks];
    }

    private function admin(): Client
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json', 'Origin' => 'http://localhost']]);
        self::getContainer()->get(SettingsSeeder::class)->seed();
        self::signInAs($client, self::staff('blocks-admin@example.org'));

        return $client;
    }
}
