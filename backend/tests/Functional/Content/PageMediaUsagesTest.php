<?php

declare(strict_types=1);

namespace App\Tests\Functional\Content;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Content\Application\DevelopmentPages;
use App\Core\Content\Infrastructure\Persistence\ContentBlockMediaUsages;
use App\Core\Content\Infrastructure\Persistence\DbalPageMediaUsages;
use App\Core\Identity\Domain\Profile;
use App\Core\Media\Domain\MediaAsset;
use App\Tests\Support\ContentV4Kernel;
use App\Tests\Support\StaffAccounts;
use Doctrine\DBAL\Connection;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\Filesystem\Filesystem;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Component\Uid\Uuid;

#[Group('content-v4')]
final class PageMediaUsagesTest extends ApiTestCase
{
    use StaffAccounts;

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    /** @return iterable<string, array{string}> */
    public static function locations(): iterable
    {
        foreach (['working', 'draft', 'published'] as $location) {
            yield $location => [$location];
        }
    }

    #[DataProvider('locations')]
    public function testPageTeasersRequireConfirmationAndPreserveRowsAndFiles(string $location): void
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();
        $container = self::getContainer();
        $container->get(DevelopmentPages::class)->load();
        self::signInAs($client, self::staff('page-media@example.invalid', profiles: [Profile::Editorial]));
        $db = $container->get(Connection::class);
        $pageId = (string) $db->fetchOne('SELECT page_id FROM page_path WHERE locale = ? AND path = ?', ['en', '']);
        $asset = new MediaAsset(Uuid::v7()->toRfc4122(), str_repeat('a', 64));
        $entities = $container->get(EntityManagerInterface::class);
        $entities->persist($asset);
        $entities->flush();
        $root = $container->getParameter('app.media_dir');
        $files = [$root . '/private/' . $asset->id, $root . '/public/' . $asset->id];
        $filesystem = new Filesystem();

        try {
            foreach ($files as $directory) {
                $filesystem->mkdir($directory);
                file_put_contents($directory . '/canary', 'Page teaser bytes');
            }
            // Usage checks read the dedicated teaser column, never the JSON payload.
            $fields = json_encode(['teaserMediaId' => null], \JSON_THROW_ON_ERROR);
            $snapshot = Uuid::v7()->toRfc4122();
            // History alone is not a use; only a language state's current pointers count.
            $db->insert('page_snapshot', ['id' => $snapshot, 'page_id' => $pageId, 'locale' => 'en', 'kind' => 'working' === $location ? 'draft' : $location, 'fields' => $fields, 'contents' => '[]', 'teaser_media_id' => $asset->id, 'digest' => hash('sha256', $fields), 'created_at' => '2031-01-01 00:00:00']);
            $url = '/api/admin/media/' . $asset->id;
            self::assertSame([], $client->request('GET', $url . '/usages')->toArray()['items']);

            if ('working' === $location) {
                $db->update('page', ['teaser_media_id' => $asset->id], ['id' => $pageId]);
            } else {
                $db->update('page_language_state', [$location . '_snapshot_id' => $snapshot], ['page_id' => $pageId, 'locale' => 'en']);
            }
            $before = $db->fetchAssociative('SELECT * FROM media_asset WHERE id = ?', [$asset->id]);
            $preview = $client->request('GET', $url . '/usages')->toArray();
            $expected = [['type' => 'page', 'id' => $pageId, 'label' => 'Home', 'href' => '/admin/content/pages/' . $pageId]];
            self::assertSame($expected, $preview['items']);
            $response = $client->request('DELETE', $url . '?version=1', ['headers' => ['Origin' => 'http://localhost', 'X-Requested-With' => 'XMLHttpRequest', 'Content-Type' => 'application/merge-patch+json'], 'body' => '{}']);
            self::assertSame(409, $response->getStatusCode());
            self::assertSame('state_conflict', $response->toArray(false)['code']);
            // The merged media lifecycle permits permanent deletion only from trash. A used
            // teaser must first refuse the actual trash operation and retain its bytes.
            $response = $client->request('POST', $url . '/trash', ['headers' => ['Origin' => 'http://localhost', 'X-Requested-With' => 'XMLHttpRequest'], 'json' => ['version' => 1]]);
            self::assertSame(409, $response->getStatusCode());
            self::assertSame('in_use', $response->toArray(false)['code']);
            self::assertSame($expected, $response->toArray(false)['items']);
            self::assertSame($preview['revision'], $response->toArray(false)['revision']);
            self::assertSame($before, $db->fetchAssociative('SELECT * FROM media_asset WHERE id = ?', [$asset->id]));

            foreach ($files as $directory) {
                self::assertSame('Page teaser bytes', file_get_contents($directory . '/canary'));
            }
            // A second reference on the same page must invalidate an earlier confirmation.
            $column = 'working' === $location ? 'draft_snapshot_id' : 'teaser_media_id';
            $db->update('working' === $location ? 'page_language_state' : 'page', [$column => 'working' === $location ? $snapshot : $asset->id], 'working' === $location ? ['page_id' => $pageId, 'locale' => 'en'] : ['id' => $pageId]);
            self::assertNotSame($preview['revision'], $client->request('GET', $url . '/usages')->toArray()['revision']);
            self::signInAs($client, self::staff('page-media-private@example.invalid', profiles: [Profile::Contact]));
            $client->request('GET', $url . '/usages');
            self::assertResponseStatusCodeSame(403);
            self::assertSame([], $container->get(DbalPageMediaUsages::class)->usages($asset->id));
            self::assertNotEmpty($container->get(DbalPageMediaUsages::class)->usages($asset->id, false));
        } finally {
            $filesystem->remove($files);
        }
    }

    public function testSharedAndUnusedContentsProtectAssetsWithActualEditorLinksOrPlainLabels(): void
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();
        $container = self::getContainer();
        $container->get(DevelopmentPages::class)->load();
        self::signInAs($client, self::staff('content-media@example.invalid', profiles: [Profile::Editorial]));
        $db = $container->get(Connection::class);
        $asset = new MediaAsset(Uuid::v7()->toRfc4122(), str_repeat('b', 64));
        $entities = $container->get(EntityManagerInterface::class);
        $entities->persist($asset);
        $entities->flush();
        $contentId = (string) $db->fetchOne('SELECT content_id FROM page_content GROUP BY content_id HAVING COUNT(*) = 2');
        $db->executeStatement('UPDATE content_block SET shared = ? WHERE content_id = ?', [json_encode(['image' => $asset->id], \JSON_THROW_ON_ERROR), $contentId]);
        $url = '/api/admin/media/' . $asset->id;
        $preview = $client->request('GET', $url . '/usages')->toArray();
        self::assertCount(2, $preview['items']);
        self::assertSame($preview['revision'], $client->request('GET', $url . '/usages?locale=de')->toArray()['revision']);

        foreach ($preview['items'] as $item) {
            self::assertSame('page', $item['type']);
            self::assertSame('/admin/content/pages/' . $item['id'], $item['href']);
            self::assertContains($item['label'], ['Home', 'References']);
        }
        $db->delete('page_content', ['content_id' => $contentId]);
        // Detaching only the working placement leaves both live snapshots using the content.
        self::assertSame($preview['items'], $client->request('GET', $url . '/usages')->toArray()['items']);

        foreach ($preview['items'] as $use) {
            $languages = $client->request('GET', '/api/admin/pages/' . $use['id'] . '/languages')->toArray()['languages'];

            foreach ($languages as $language) {
                if ('published' !== $language['state']) {
                    continue;
                }
                $withdrawn = $client->request('POST', '/api/admin/pages/' . $use['id'] . '/languages/' . $language['locale'] . '/state', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['to' => 'draft', 'revision' => $language['version']]]);
                self::assertSame(200, $withdrawn->getStatusCode(), $withdrawn->getContent(false));
            }
        }
        $unused = $client->request('GET', $url . '/usages')->toArray();
        self::assertSame([['type' => 'content', 'id' => $contentId, 'label' => 'Shared section', 'href' => null]], $unused['items']);
        self::assertNotSame($preview['revision'], $unused['revision']);
        $before = $db->fetchAssociative('SELECT * FROM media_asset WHERE id = ?', [$asset->id]);
        $refused = $client->request('POST', $url . '/trash', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['version' => 1]]);
        self::assertSame(409, $refused->getStatusCode());
        self::assertSame('in_use', $refused->toArray(false)['code']);
        self::assertSame($unused['items'], $refused->toArray(false)['items']);
        self::assertSame($before, $db->fetchAssociative('SELECT * FROM media_asset WHERE id = ?', [$asset->id]));
        self::signInAs($client, self::staff('content-media-contact@example.invalid', profiles: [Profile::Contact]));
        self::assertSame([], $container->get(ContentBlockMediaUsages::class)->usages($asset->id));
        self::assertNotEmpty($container->get(ContentBlockMediaUsages::class)->usages($asset->id, false));
    }

    /**
     * A document linked by its id in a text (#2598) is a use like an image: it stands under "Used in", and the trash
     * asks before the link loses its target. The id is read in any case of its letters, as the renderer reads it.
     */
    public function testADocumentLinkedByItsIdInATextIsAUseAndTheTrashAsksFirst(): void
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();
        $container = self::getContainer();
        $container->get(DevelopmentPages::class)->load();
        self::signInAs($client, self::staff('content-document@example.invalid', profiles: [Profile::Editorial]));
        $db = $container->get(Connection::class);
        $entities = $container->get(EntityManagerInterface::class);
        $linked = new MediaAsset(Uuid::v7()->toRfc4122(), str_repeat('c', 64), 'document');
        $linked->title = ['en' => 'Price list'];
        $other = new MediaAsset(Uuid::v7()->toRfc4122(), str_repeat('d', 64), 'document');
        $other->title = ['en' => 'Not linked'];
        $entities->persist($linked);
        $entities->persist($other);
        $entities->flush();
        $text = $db->fetchAssociative('SELECT t.block_id, t.locale, t.fields FROM content_block_text t JOIN content_block b ON b.block_id = t.block_id JOIN page_content p ON p.content_id = b.content_id ORDER BY t.block_id, t.locale');
        self::assertIsArray($text);
        $fields = json_decode((string) $text['fields'], true, flags: \JSON_THROW_ON_ERROR);
        $write = static function (string $markdown) use ($db, $text, $fields): void {
            $db->executeStatement('UPDATE content_block_text SET fields = ? WHERE block_id = ? AND locale = ?', [json_encode(['body' => $markdown] + $fields, \JSON_THROW_ON_ERROR), $text['block_id'], $text['locale']]);
        };
        $usages = static fn (string $id): array => $client->request('GET', '/api/admin/media/' . $id . '/usages')->toArray()['items'];
        self::assertSame([], $usages($linked->id));
        $items = [];

        foreach ([$linked->id, strtoupper($linked->id)] as $written) {
            $write('Read the [price list](media:' . $written . ' "PDF") before you order.');
            $items = $usages($linked->id);
            self::assertNotSame([], $items, $written);
            self::assertSame([], array_diff(array_column($items, 'type'), ['page', 'content']));
        }
        // Another document, and a text that names an id without the prefix of a link, are no use.
        self::assertSame([], $usages($other->id));
        $refused = $client->request('POST', '/api/admin/media/' . $linked->id . '/trash', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['version' => 1]]);
        self::assertSame([409, 'in_use', $items], [$refused->getStatusCode(), $refused->toArray(false)['code'], $refused->toArray(false)['items']]);
        self::assertFalse((bool) $db->fetchOne('SELECT trashed FROM media_asset WHERE id = ?', [$linked->id]));
        $write('The document ' . $linked->id . ' is named here and linked nowhere.');
        self::assertSame([], $usages($linked->id));
        // An example in code is not a link: the page shows it as written, and the document stays free.
        $link = '[price list](media:' . $linked->id . ')';
        $write('Write `' . $link . "` to link it:\n\n```\n" . $link . "\n```\n\n~~~bash\n" . $link . "\n~~~\n\n    " . $link);
        self::assertSame([], $usages($linked->id));
        // A real link beside an example still counts.
        $write('`' . $link . '` gives ' . $link . '.');
        self::assertNotSame([], $usages($linked->id));
        $write('Nothing links it now.');
        self::assertSame(200, $client->request('POST', '/api/admin/media/' . $linked->id . '/trash', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['version' => 1]])->getStatusCode());
    }

    /** @param array<array-key, mixed> $options */
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new ContentV4Kernel('test', true);
    }
}
