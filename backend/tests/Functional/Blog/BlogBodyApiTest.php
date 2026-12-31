<?php

declare(strict_types=1);

namespace App\Tests\Functional\Blog;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Blog\Infrastructure\Persistence\DefaultCategorySeeder;
use App\Core\Identity\Domain\Profile;
use App\Core\Media\Domain\MediaAddress;
use App\Core\Media\Domain\MediaAsset;
use App\Tests\Support\BlogPermissions;
use App\Tests\Support\StaffAccounts;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\Filesystem\Filesystem;
use Symfony\Component\Uid\Uuid;
use Symfony\Contracts\HttpClient\ResponseInterface;

final class BlogBodyApiTest extends ApiTestCase
{
    use StaffAccounts;

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    /** @var list<string> */
    private array $directories = [];

    protected function tearDown(): void
    {
        new Filesystem()->remove($this->directories);
        parent::tearDown();
    }

    public function testLeadCaptionIsExplicitAndDetailOnly(): void
    {
        $id = $this->asset();
        $client = $this->client(Profile::Editorial);
        $body = ['status' => 'published', 'publishedAt' => '2000-01-01T00:00:00Z', 'teaserMediaId' => $id, 'translations' => [['locale' => 'en', 'title' => 'Lead', 'slug' => 'lead', 'excerpt' => '', 'bodyMarkdown' => 'Body']]];
        $url = '/api/admin/blog/posts';

        foreach ([str_repeat('ä', 2001), ['en' => 'wrong']] as $invalid) {
            $body['translations'][0]['teaserCaption'] = $invalid;
            self::assertSame(422, $this->send($client, 'POST', $url, $body)->getStatusCode());
        }

        $body['translations'][0]['teaserCaption'] = 'Public caption';
        $post = $this->send($client, 'POST', $url, $body)->toArray();
        self::assertSame('Public caption', $post['translations'][0]['teaserCaption']);
        $detail = $client->request('GET', '/api/blog/posts/en/lead');
        self::assertSame('Public caption', $detail->toArray()['teaserCaption']);
        self::assertStringNotContainsString('PRIVATE-CAPTION-CANARY', $detail->getContent());
        $list = $client->request('GET', '/api/blog/posts?locale=en')->toArray();
        self::assertSame('lead', $list['items'][0]['slug']);
        self::assertArrayNotHasKey('teaserCaption', $list['items'][0]);

        unset($body['translations'][0]['teaserCaption']);
        $updated = $this->send($client, 'PUT', $url . '/' . $post['id'], $body + ['version' => $post['version']])->toArray();
        self::assertSame('Public caption', $updated['translations'][0]['teaserCaption']);
        $clear = $body;
        $clear['translations'][0]['teaserCaption'] = '';
        $cleared = $this->send($client, 'PUT', $url . '/' . $post['id'], $clear + ['version' => $updated['version']])->toArray();
        self::assertSame('', $cleared['translations'][0]['teaserCaption']);

        $body['translations'][0]['slug'] = 'silent';
        self::assertSame(201, $this->send($client, 'POST', $url, $body)->getStatusCode());
        $silent = $client->request('GET', '/api/blog/posts/en/silent');
        self::assertNull($silent->toArray()['teaserCaption']);
        self::assertStringNotContainsString('PRIVATE-CAPTION-CANARY', $silent->getContent());

        $body['translations'][0]['slug'] = 'redacted';
        $body['translations'][0]['teaserCaption'] = 'info@example.com';
        self::assertSame(201, $this->send($client, 'POST', $url, $body)->getStatusCode());
        self::assertNull($client->request('GET', '/api/blog/posts/en/redacted')->toArray()['teaserCaption']);

        $admin = $url . '/' . $post['id'];
        $state = '/api/admin/content/' . $post['id'] . '/languages/en/state';
        self::assertSame(200, $this->send($client, 'POST', $state, ['to' => 'published'])->getStatusCode());
        $body['version'] = $client->request('GET', $admin)->toArray()['version'];
        $body['translations'][0]['slug'] = 'lead';
        $body['translations'][0]['teaserCaption'] = 'New caption';
        self::assertSame(200, $this->send($client, 'PUT', $admin, $body)->getStatusCode());
        unset($body['translations'][0]['teaserCaption']);
        self::assertSame(409, $this->send($client, 'PUT', $admin, $body)->getStatusCode());
        $public = '/api/blog/posts/en/lead';
        self::assertNull($client->request('GET', $public)->toArray()['teaserCaption']);
        self::assertSame(200, $this->send($client, 'POST', $state, ['to' => 'published'])->getStatusCode());
        self::assertSame('New caption', $client->request('GET', $public)->toArray()['teaserCaption']);

        $em = self::getContainer()->get(EntityManagerInterface::class);
        $asset = $em->find(MediaAsset::class, $id);
        self::assertNotNull($asset);
        $asset->decideRelease(null, []);
        $em->flush();
        self::assertNull($client->request('GET', $public)->toArray()['teaserCaption']);
    }

    public function testPipeTablesKeepTheSameHtmlInThePostPreviewAndPublishedBody(): void
    {
        $editor = $this->client(Profile::Editorial);

        /** @var list<array{name: string, markdown: string, html: string}> $tables */
        $tables = json_decode((string) file_get_contents(__DIR__ . '/../../../../frontend/libs/core/testing/markdown-tables.json'), true, 512, \JSON_THROW_ON_ERROR);

        foreach ($tables as $index => $table) {
            $preview = $this->send($editor, 'POST', '/api/admin/blog/preview', ['locale' => 'en', 'bodyMarkdown' => $table['markdown']])->toArray();
            self::assertSame(['bodyHtml' => $table['html']], $preview, $table['name']);
            $slug = 'table-' . $index;
            $this->post($editor, $slug, $table['markdown'], true);
            $public = $editor->request('GET', '/api/blog/posts/en/' . $slug)->toArray();
            self::assertSame($table['html'], $public['bodyHtml'], $table['name']);
            self::assertArrayNotHasKey('bodyMarkdown', $public);
        }
    }

    public function testPreviewIsAuthorizedBoundedUncachedAndStoresNothing(): void
    {
        $input = ['locale' => 'en', 'bodyMarkdown' => "## Safe preview\n\n<script>evil()</script>"];
        self::assertSame(401, $this->send($this->client(null), 'POST', '/api/admin/blog/preview', $input)->getStatusCode());
        self::assertSame(403, $this->send($this->client(Profile::Contact), 'POST', '/api/admin/blog/preview', $input)->getStatusCode());
        $editor = $this->client(Profile::Editorial);
        self::getContainer()->get(BlogPermissions::class)->publish = false;
        $before = self::db()->fetchOne('SELECT COUNT(*) FROM blog_post');
        $preview = $this->send($editor, 'POST', '/api/admin/blog/preview', $input);
        self::assertSame(200, $preview->getStatusCode());
        self::assertSame(['bodyHtml'], array_keys($preview->toArray()));
        self::assertSame('<h2>Safe preview</h2>', trim($preview->toArray()['bodyHtml']));
        self::assertStringContainsString('no-store', $preview->getHeaders()['cache-control'][0]);
        self::assertSame(403, $this->send($editor, 'POST', '/api/admin/blog/preview', $input, 'https://outside.invalid')->getStatusCode());

        foreach ([['locale' => 'xx', 'bodyMarkdown' => 'Source'], ['locale' => 'en', 'bodyMarkdown' => str_repeat('ä', 131073)], [...$input, 'operator' => 'PRIVATE-CANARY'], ['locale' => 'en']] as $invalid) {
            self::assertSame(422, $this->send($editor, 'POST', '/api/admin/blog/preview', $invalid)->getStatusCode());
        }
        self::assertSame(['bodyHtml' => ''], $this->send($editor, 'POST', '/api/admin/blog/preview', ['locale' => 'en', 'bodyMarkdown' => ''])->toArray());
        self::assertSame(400, $editor->request('POST', '/api/admin/blog/preview', ['headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'application/json'], 'body' => '{broken'])->getStatusCode());
        self::assertSame(413, $editor->request('POST', '/api/admin/blog/preview', ['headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'application/json'], 'body' => str_repeat(' ', 2097153)])->getStatusCode());
        self::assertSame($before, self::db()->fetchOne('SELECT COUNT(*) FROM blog_post'));
        self::getContainer()->get(BlogPermissions::class)->publish = true;
    }

    public function testPublishedDetailAndUnsavedPreviewUseTheSamePositiveRenderer(): void
    {
        $id = $this->asset();
        $editor = $this->client(Profile::Editorial);
        $source = "Before\n\n" . $this->image($id) . "\nAfter";
        $preview = $this->send($editor, 'POST', '/api/admin/blog/preview', ['locale' => 'en', 'bodyMarkdown' => $source])->toArray()['bodyHtml'];
        $this->post($editor, 'body-image', $source, true);
        $public = $editor->request('GET', '/api/blog/posts/en/body-image')->toArray();
        // The public body is the preview with public addresses, built by the one address builder (#2596). The fixture
        // released the image past the application, so it has no name and keeps the plain address.
        $expected = preg_replace_callback('#/api/admin/media/([a-f0-9-]{36})/preview/(v1-[a-f0-9]{64})/(\d+)\.webp#', static fn (array $address): string => MediaAddress::image($address[1], $address[2], null, (int) $address[3]), $preview, -1, $addresses);
        self::assertGreaterThanOrEqual(2, $addresses);
        self::assertStringContainsString('/v1-' . str_repeat('a', 64) . '/320.webp', (string) $expected);
        self::assertSame($expected, $public['bodyHtml']);
        self::assertStringContainsString('<picture>', $preview);
        self::assertStringContainsString('srcset=', $preview);
        self::assertStringContainsString('width="640"', $preview);
        self::assertStringContainsString('height="320"', $preview);
        self::assertStringContainsString('loading="lazy"', $preview);
        self::assertStringNotContainsString('PRIVATE-', json_encode($public, \JSON_THROW_ON_ERROR));
        self::assertArrayNotHasKey('bodyMarkdown', $public);
        self::assertArrayNotHasKey('version', $public);
        self::assertArrayNotHasKey('status', $public);
    }

    public function testAnImageBlockCountsAsAUsageOfItsAsset(): void
    {
        $id = $this->asset();
        $editor = $this->client(Profile::Editorial);
        $page = $this->send($editor, 'POST', '/api/admin/blog/posts', ['status' => 'draft', 'kind' => 'page', 'blocks' => [['type' => 'image', 'shared' => ['media' => $id]]], 'translations' => [['locale' => 'en', 'title' => 'block-page', 'slug' => 'block-page', 'excerpt' => '', 'bodyMarkdown' => '']]]);
        self::assertSame(201, $page->getStatusCode(), $page->getContent(false));
        self::assertSame([$page->toArray()['id']], array_column($editor->request('GET', '/api/admin/media/' . $id . '/usages')->toArray()['items'], 'id'));
    }

    public function testDarkFigureReferenceIsAUsageAndCannotBeTrashedWithoutConfirmation(): void
    {
        $light = $this->asset();
        $dark = $this->asset();
        $editor = $this->client(Profile::Editorial);
        $source = "```bx-image\n" . json_encode(['id' => $light, 'darkId' => $dark], \JSON_THROW_ON_ERROR) . "\n```";
        $post = $this->post($editor, 'dark-usage', $source);

        foreach ([$light, $dark] as $id) {
            $usages = $editor->request('GET', '/api/admin/media/' . $id . '/usages')->toArray();
            self::assertSame([$post['id']], array_column($usages['items'], 'id'));
        }
        $trash = $this->send($editor, 'POST', '/api/admin/media/' . $dark . '/trash', ['version' => 2]);
        self::assertSame(409, $trash->getStatusCode());
        self::assertSame($source, self::db()->fetchOne('SELECT body_markdown FROM blog_post_translation WHERE post_id = ?', [$post['id']]));
        self::assertSame(0, (int) self::db()->fetchOne('SELECT trashed FROM media_asset WHERE id = ?', [$dark]));
    }

    /** A post of the old model links a document by its id (#2598): "Used in" names it and the trash asks. */
    public function testADocumentLinkInAPostCountsAsAUsageAndTheTrashAsks(): void
    {
        $document = new MediaAsset(Uuid::v7()->toRfc4122(), hash('sha256', 'list'), 'document');
        $document->title = ['en' => 'List'];
        $document->mime = 'application/pdf';
        $document->markReady();
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $em->persist($document);
        $em->flush();
        $document->decideRelease([['name' => 'file', 'mime' => 'application/pdf', 'width' => 0, 'height' => 0, 'bytes' => 9, 'checksum' => 'x']], ['by' => 'test']);
        $em->flush();
        $id = $document->id;
        $version = $document->version;
        $editor = $this->client(Profile::Editorial);
        // The id as somebody may have typed it: in capitals, with a place behind it.
        $draft = $this->post($editor, 'linking-draft', '[the list](media:' . strtoupper($id) . '#page=2)');
        $published = $this->post($editor, 'linking-published', '[the list](media:' . $id . ')', true);
        $this->post($editor, 'only-an-example', 'Write `[the list](media:' . $id . ')`.', true);

        $usages = $editor->request('GET', '/api/admin/media/' . $id . '/usages')->toArray()['items'];
        self::assertEqualsCanonicalizing([$draft['id'], $published['id']], array_column($usages, 'id'));
        self::assertSame(409, $this->send($editor, 'POST', '/api/admin/media/' . $id . '/trash', ['version' => $version])->getStatusCode());
        self::assertSame(0, (int) self::db()->fetchOne('SELECT trashed FROM media_asset WHERE id = ?', [$id]));
        // A link to a document that is not released holds back no publication: the post shows the words alone.
        $private = new MediaAsset(Uuid::v7()->toRfc4122(), hash('sha256', 'private'), 'document');
        $em->persist($private);
        $em->flush();
        $this->post($editor, 'linking-private', 'Ask for [the draft](media:' . $private->id . ').', true);
        $html = $editor->request('GET', '/api/blog/posts/en/linking-private')->toArray()['bodyHtml'];
        self::assertStringContainsString('Ask for the draft.', $html);
        self::assertStringNotContainsString($private->id, $html);
    }

    public function testPairedPreviewRequiresMediaReadAndUsesOnlyTheAuthorizedPreviewProjection(): void
    {
        $light = $this->asset();
        $dark = $this->asset();
        $editor = $this->client(Profile::Editorial);
        $source = "```bx-image\n" . json_encode(['id' => $light, 'darkId' => $dark], \JSON_THROW_ON_ERROR) . "\n```";
        $input = ['locale' => 'en', 'bodyMarkdown' => $source];
        $response = $this->send($editor, 'POST', '/api/admin/blog/preview', $input);
        self::assertSame(200, $response->getStatusCode());
        $html = $response->toArray()['bodyHtml'];
        self::assertStringContainsString('/api/admin/media/' . $dark . '/preview/', $html);
        self::assertStringContainsString('/api/admin/media/' . $light . '/preview/', $html);
        self::assertStringNotContainsString('PRIVATE-', $html);
        $permissions = self::getContainer()->get(BlogPermissions::class);
        $permissions->mediaRead = false;

        try {
            $denied = $this->send($editor, 'POST', '/api/admin/blog/preview', $input);
            self::assertSame(403, $denied->getStatusCode());
            self::assertStringNotContainsString($dark, $denied->getContent(false));
            self::assertStringNotContainsString('bodyHtml', $denied->getContent(false));
        } finally {
            $permissions->mediaRead = true;
        }
    }

    public function testBodyUsagesDecodeEscapesAndStaleConfirmationPreservesRowsAndFiles(): void
    {
        $id = $this->asset();
        $editor = $this->client(Profile::Editorial);
        $source = $this->image($id);
        $one = $this->post($editor, 'one', $source, true);
        $preview = $editor->request('GET', '/api/admin/media/' . $id . '/usages')->toArray();
        self::assertSame([$one['id']], array_column($preview['items'], 'id'));
        $file = self::getContainer()->getParameter('app.media_dir') . '/private/' . $id . '/original';
        $hash = hash_file('sha256', $file);

        // Another placement in the same post keeps the visible usage list but changes its internal revision.
        $newSource = $source . "\n\n```bx-gallery\n" . json_encode(['items' => [['id' => $id]]], \JSON_THROW_ON_ERROR) . "\n```";
        $replacement = ['status' => 'published', 'publishedAt' => '2000-01-01T00:00:00Z', 'version' => $one['version'], 'translations' => [['locale' => 'en', 'title' => 'one', 'slug' => 'one', 'excerpt' => 'Excerpt', 'bodyMarkdown' => $newSource], ['locale' => 'de', 'title' => 'one', 'slug' => 'one-de', 'excerpt' => 'Excerpt', 'bodyMarkdown' => $source]]];
        self::assertSame(200, $this->send($editor, 'PUT', '/api/admin/blog/posts/' . $one['id'], $replacement)->getStatusCode());
        $url = '/api/admin/media/' . $id;
        $stale = $this->send($editor, 'POST', $url . '/trash', ['version' => 2, 'confirm' => true, 'usageRevision' => $preview['revision']]);
        self::assertSame(409, $stale->getStatusCode());
        self::assertSame($preview['items'], $stale->toArray(false)['items']);
        self::assertNotSame($preview['revision'], $stale->toArray(false)['revision']);
        self::assertSame($hash, hash_file('sha256', $file));

        $escaped = str_replace($id, '\\u0030' . substr(strtoupper($id), 1), $source);
        $two = $this->post($editor, 'two', str_replace('```', '~~~', $escaped));
        $this->post($editor, 'only-code', "````text\n" . $source . "````\n\nPlain ID " . $id);
        $fresh = $editor->request('GET', '/api/admin/media/' . $id . '/usages')->toArray();
        $actual = array_column($fresh['items'], 'id');
        sort($actual);
        $expected = [$one['id'], $two['id']];
        sort($expected);
        self::assertSame($expected, $actual);
        self::assertSame(409, $this->send($editor, 'POST', $url . '/trash', ['version' => 2, 'confirm' => true, 'usageRevision' => $stale->toArray(false)['revision']])->getStatusCode());
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM media_asset WHERE id = ?', [$id]));
        self::assertSame($hash, hash_file('sha256', $file));
        $oldEtag = $editor->request('GET', '/api/blog/posts/en/one')->getHeaders()['etag'][0];
        $trashed = $this->send($editor, 'POST', $url . '/trash', ['version' => 2, 'confirm' => true, 'usageRevision' => $fresh['revision']]);
        self::assertSame(200, $trashed->getStatusCode());
        self::assertTrue($trashed->toArray()['trashed']);
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM media_asset WHERE id = ?', [$id]));
        self::assertSame($hash, hash_file('sha256', $file));
        $afterTrash = $editor->request('GET', '/api/blog/posts/en/one', ['headers' => ['If-None-Match' => $oldEtag]]);
        self::assertSame(200, $afterTrash->getStatusCode());
        self::assertStringNotContainsString('<img', $afterTrash->toArray()['bodyHtml']);
        self::assertSame(204, $this->send($editor, 'DELETE', $url . '?version=' . $trashed->toArray()['version'] . '&confirm=true&usageRevision=' . $fresh['revision'])->getStatusCode());
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM media_asset WHERE id = ?', [$id]));
        self::assertFileDoesNotExist($file);
        self::assertSame(3, (int) self::db()->fetchOne('SELECT COUNT(*) FROM blog_post'));
        self::assertSame($newSource, self::db()->fetchOne('SELECT body_markdown FROM blog_post_translation WHERE post_id = ? AND locale = ?', [$one['id'], 'en']));
        $after = $editor->request('GET', '/api/blog/posts/en/one', ['headers' => ['If-None-Match' => $oldEtag]]);
        self::assertSame(200, $after->getStatusCode());
        self::assertStringNotContainsString('<img', $after->toArray()['bodyHtml']);
    }

    private function asset(): string
    {
        $asset = new MediaAsset(Uuid::v7()->toRfc4122(), str_repeat('a', 64));
        $asset->alt = ['en' => 'Synthetic public alt'];
        $asset->caption = ['en' => 'PRIVATE-CAPTION-CANARY'];
        $asset->filename = 'PRIVATE-FILENAME-CANARY.png';
        $asset->addVariant(320, 160, 20);
        $asset->addVariant(640, 320, 40);
        $asset->markReady();
        \App\Tests\Support\ReleasedPreviewFixture::grant($asset);
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $em->persist($asset);
        $em->flush();
        $directory = self::getContainer()->getParameter('app.media_dir') . '/private/' . $asset->id;
        new Filesystem()->mkdir($directory);
        file_put_contents($directory . '/original', 'Synthetic private image bytes');
        $this->directories[] = $directory;

        return $asset->id;
    }

    /** @return array<string, mixed> */
    private function post(Client $client, string $slug, string $source, bool $published = false): array
    {
        $response = $this->send($client, 'POST', '/api/admin/blog/posts', ['status' => $published ? 'published' : 'draft', 'publishedAt' => $published ? '2000-01-01T00:00:00Z' : null, 'translations' => [['locale' => 'en', 'title' => $slug, 'slug' => $slug, 'excerpt' => 'Excerpt', 'bodyMarkdown' => $source]]]);
        self::assertSame(201, $response->getStatusCode(), $response->getContent(false));

        return $response->toArray();
    }

    private function client(?Profile $profile): Client
    {
        self::getContainer()->get(DefaultCategorySeeder::class)->seed();
        self::getContainer()->get(\App\Core\Site\Infrastructure\Persistence\NavigationSeeder::class)->seed();
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();

        if ($profile instanceof Profile) {
            self::signInAs($client, self::staff(uniqid('body-', true) . '@example.invalid', profiles: [$profile]));
        }

        return $client;
    }

    /** @param array<string, mixed> $body */
    private function send(Client $client, string $method, string $path, array $body = [], string $origin = 'http://localhost'): ResponseInterface
    {
        return $client->request($method, $path, ['headers' => ['Origin' => $origin, 'Content-Type' => 'application/json', 'X-Requested-With' => 'XMLHttpRequest'], 'body' => json_encode((object) $body, \JSON_THROW_ON_ERROR)]);
    }

    private function image(string $id): string
    {
        return "```bx-image\n" . json_encode(['id' => $id], \JSON_THROW_ON_ERROR) . "\n```\n";
    }
}
