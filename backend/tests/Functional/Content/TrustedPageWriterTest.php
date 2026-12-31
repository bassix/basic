<?php

declare(strict_types=1);

namespace App\Tests\Functional\Content;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Blog\Application\WriteTaxonomy;
use App\Core\Content\Application\Blocks\BlockStore;
use App\Core\Content\Application\ContentStore;
use App\Core\Content\Application\DevelopmentPages;
use App\Core\Content\Application\PagePublication;
use App\Core\Content\Application\TrustedPageWriter;
use App\Core\Content\Domain\Block;
use App\Core\Content\Domain\Content;
use App\Core\Content\Infrastructure\Persistence\PublicationDrafts;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Rejected;
use App\Tests\Support\ContentV4Kernel;
use App\Tests\Support\MutableClock;
use App\Tests\Support\PublicationMedia;
use App\Tests\Support\StaffAccounts;
use Doctrine\DBAL\Connection;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Component\Uid\Uuid;

#[Group('content-v4')]
#[Group('critical')]
final class TrustedPageWriterTest extends ApiTestCase
{
    use StaffAccounts;
    use PublicationMedia;
    #[\Override] protected static ?bool $alwaysBootKernel = true;

    protected function tearDown(): void
    {
        $this->cleanPublicationMedia();
        parent::tearDown();
        // Release the test kernel's service cycles before the rest of the one-process suite.
        gc_collect_cycles();
    }

    public function testDarkImageSurvivesStorageAndPublicationAndBothImagesAreReleased(): void
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();
        $container = self::getContainer();
        $container->get(DevelopmentPages::class)->load();
        $db = $container->get(Connection::class);
        $page = (string) $db->fetchOne('SELECT page_id FROM page_path WHERE locale = ? AND path = ?', ['fr', 'references']);
        $content = (string) $db->fetchOne('SELECT content_id FROM page_content WHERE page_id = ?', [$page]);
        $light = $this->readyImage(['fr' => 'Light metadata']);
        $dark = $this->readyImage(['fr' => 'Dark metadata']);
        $image = new Block(
            Uuid::v7()->toRfc4122(),
            'image',
            1,
            ['media' => $light->id, 'darkMedia' => $dark->id],
            ['fr' => ['alt' => 'Shared description']],
        );
        $blocks = [...$container->get(BlockStore::class)->find($content), $image];
        $container->get(ContentStore::class)->save(new Content($content, 'Paired image', $blocks, 2), 1);
        $stored = $container->get(BlockStore::class)->find($content);
        $last = array_last($stored);
        self::assertInstanceOf(Block::class, $last);
        self::assertSame(2, $last->version);
        self::assertSame($dark->id, $last->shared['darkMedia']);
        $container->get(TrustedPageWriter::class)->language($page, 'fr');
        $result = $client->request('GET', '/api/pages/fr/references')->toArray();
        $publicBlocks = array_merge(...array_column($result['contents'], 'blocks'));
        $projected = array_values(array_filter($publicBlocks, static fn (array $block): bool => $block['id'] === $image->id));
        self::assertCount(1, $projected);
        self::assertSame('Shared description', $projected[0]['fields']['alt']);
        self::assertStringContainsString($light->id, $projected[0]['fields']['media']['variants'][0]['url']);
        self::assertStringContainsString($dark->id, $projected[0]['fields']['darkMedia']['variants'][0]['url']);
        $released = $db->fetchFirstColumn('SELECT id FROM media_asset WHERE released_profile IS NOT NULL AND id IN (?, ?)', [$light->id, $dark->id]);
        self::assertEqualsCanonicalizing([$light->id, $dark->id], $released);
        $snapshots = $this->snapshots($db, $page);
        self::assertStringContainsString($dark->id, implode('', $snapshots['blocks']));
    }

    public function testConsoleAndEditorShareSnapshotRulesAndOnlyTrustedAccountlessPlansRun(): void
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();
        $c = self::getContainer();
        $clock = new MutableClock('2031-03-01T10:00:00+00:00');
        $c->set(Clock::class, $clock);
        $c->get(DevelopmentPages::class)->load();
        $db = $c->get(Connection::class);
        $id = (string) $db->fetchOne('SELECT page_id FROM page_path WHERE locale = ? AND path = ?', ['fr', 'references']);
        $image = $this->readyImage(['fr' => 'Console release']);
        $contentId = (string) $db->fetchOne('SELECT content_id FROM page_content WHERE page_id = ?', [$id]);
        $blocks = $c->get(BlockStore::class)->find($contentId);
        $blocks[] = new Block(Uuid::v7()->toRfc4122(), 'image', 1, ['media' => $image->id], []);
        $c->get(ContentStore::class)->save(new Content($contentId, 'Shared section', $blocks, 2), 1);
        $writer = $c->get(TrustedPageWriter::class);
        $writer->language($id, 'fr');
        $console = $client->request('GET', '/api/pages/fr/references')->toArray();
        self::assertStringContainsString($image->id, json_encode($console, JSON_THROW_ON_ERROR));
        self::assertNotNull($db->fetchOne('SELECT released_profile FROM media_asset WHERE id = ?', [$image->id]));
        $snapshots = $this->snapshots($db, $id);
        $states = $db->fetchAllAssociative('SELECT state FROM page_language_state WHERE page_id = ? AND locale = ?', [$id, 'fr']);
        self::assertSame([['state' => 'published']], $states);
        $writer->language($id, 'fr', 'draft');
        $actor = self::staff('trusted-writer@example.invalid');
        self::signInAs($client, $actor);
        $check = $client->request('GET', '/api/admin/pages/' . $id . '/publication-check?locale=fr')->toArray();
        $languages = $client->request('GET', '/api/admin/pages/' . $id . '/languages')->toArray()['languages'];
        $language = array_find($languages, static fn (array $row): bool => 'fr' === $row['locale']);
        $response = $client->request('POST', '/api/admin/pages/' . $id . '/languages/fr/state', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['to' => 'published', 'revision' => $language['version'], 'checkRevision' => $check['checkRevisions']['fr']]]);
        self::assertSame(200, $response->getStatusCode(), $response->getContent(false));
        self::assertSame($console, $client->request('GET', '/api/pages/fr/references')->toArray());
        self::assertSame($snapshots, $this->snapshots($db, $id));
        $this->checkTerms($client);

        $at = $clock->now()->modify('+1 day');
        // A trusted overwrite may re-plan a retained published row, then replace that schedule in place.
        $writer->language($id, 'fr', 'scheduled', $at);
        self::assertSame(404, $client->request('GET', '/api/pages/fr/references')->getStatusCode());
        $at = $at->modify('+1 day');
        $writer->language($id, 'fr', 'scheduled', $at);
        self::assertSame($at->format('Y-m-d H:i:s'), $db->fetchOne(
            'SELECT publish_at FROM page_language_state WHERE page_id = ? AND locale = ?',
            [$id, 'fr'],
        ));
        $clock->advance(86400);
        self::assertSame(0, $c->get(PagePublication::class)->promoteDue());
        self::assertSame(404, $client->request('GET', '/api/pages/fr/references')->getStatusCode());
        $clock->advance(86400);
        self::assertSame(1, $c->get(PagePublication::class)->promoteDue());
        self::assertSame(200, $client->request('GET', '/api/pages/fr/references')->getStatusCode());

        $writer->language($id, 'fr', 'draft');
        $writer->language($id, 'fr', 'scheduled', $at->modify('+1 day'));
        // A plan carrying an account is checked even if it also carries the trusted marker.
        $db->update('page_language_state', ['release_plan' => PublicationDrafts::json(['actor' => 'missing-account', 'trusted' => true, 'ids' => []])], ['page_id' => $id, 'locale' => 'fr']);
        $clock->advance(86400);
        self::assertSame(0, $c->get(PagePublication::class)->promoteDue());
        self::assertSame('release_not_permitted', $db->fetchOne('SELECT publish_failure FROM page_language_state WHERE page_id = ? AND locale = ?', [$id, 'fr']));

        $writer->language($id, 'fr', 'scheduled', $clock->now()->modify('+1 day'));
        $db->update('page_language_state', ['release_plan' => '{"actor":null,"ids":[]}'], ['page_id' => $id, 'locale' => 'fr']);
        $clock->advance(86400);
        self::assertSame(0, $c->get(PagePublication::class)->promoteDue());
        self::signInAs($client, $actor);
        $before = $db->fetchAssociative('SELECT state,version FROM page_language_state WHERE page_id = ? AND locale = ?', [$id, 'fr']);
        $invalid = $client->request('POST', '/api/admin/pages/' . $id . '/languages/fr/state', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['to' => 'published', 'revision' => 0, 'trusted' => true]]);
        self::assertSame(422, $invalid->getStatusCode());
        self::assertSame($before, $db->fetchAssociative('SELECT state,version FROM page_language_state WHERE page_id = ? AND locale = ?', [$id, 'fr']));
        $client->getKernelBrowser()->getCookieJar()->clear();
        $denied = $client->request('POST', '/api/admin/pages/' . $id . '/languages/fr/state', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['to' => 'published', 'revision' => 0, 'trusted' => true]]);
        self::assertSame(401, $denied->getStatusCode());
        self::assertSame(404, $client->request('POST', '/api/content/trusted', ['json' => ['pageId' => $id]])->getStatusCode());
    }

    /** @param array<array-key, mixed> $options */
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new ContentV4Kernel('test', true);
    }

    private function checkTerms(Client $client): void
    {
        $c = self::getContainer();
        $category = $c->get(WriteTaxonomy::class)->save('categories', null, ['translations' => [['locale' => 'en', 'name' => 'Console category', 'slug' => 'console-category']]]);
        $body = ['entry' => ['root' => 'nav:main'], 'translations' => [['locale' => 'en', 'title' => 'Journal', 'slug' => 'journal', 'slugAutomatic' => false]], 'contents' => []];
        $listing = $client->request('POST', '/api/admin/pages', ['headers' => ['Origin' => 'http://localhost'], 'json' => [...$body, 'type' => 'listing', 'listingType' => 'blog']])->toArray();
        $body['entry']['parentId'] = $listing['entryId'];
        $body['contents'] = [['new' => ['type' => 'section', 'name' => 'Post text', 'blocks' => [['type' => 'text', 'translations' => ['en' => ['body' => 'Console post']]]]]]];
        $post = $client->request('POST', '/api/admin/pages', ['headers' => ['Origin' => 'http://localhost'], 'json' => [...$body, 'type' => 'post', 'categoryIds' => [$category], 'newTags' => ['Console tag']]])->toArray();
        $writer = $c->get(TrustedPageWriter::class);
        $writer->terms($post['id'], [], []);
        $empty = $client->request('GET', '/api/admin/pages/' . $post['id'])->toArray();
        self::assertSame([], $empty['categoryIds']);
        self::assertSame([], $empty['tagIds']);
        $writer->terms($post['id'], $post['categoryIds'], $post['tagIds']);
        $restored = $client->request('GET', '/api/admin/pages/' . $post['id'])->toArray();
        self::assertSame($post['categoryIds'], $restored['categoryIds']);
        self::assertSame($post['tagIds'], $restored['tagIds']);

        try {
            $writer->terms($post['id'], [Uuid::v7()->toRfc4122()], []);
            self::fail('An unknown term must be refused.');
        } catch (Rejected $error) {
            self::assertSame('unavailable', $error->violations[0]['code']);
        }
        self::assertSame($restored, $client->request('GET', '/api/admin/pages/' . $post['id'])->toArray());
    }

    /** Snapshot identities vary per publication; compare their canonical fields and validate both digest formulas.
     * @return array{fields:string,contents:list<array<string,mixed>>,blocks:list<string>} */
    private function snapshots(Connection $db, string $id): array
    {
        $page = $db->fetchAssociative('SELECT s.* FROM page_snapshot s JOIN page_language_state l ON l.published_snapshot_id = s.id WHERE l.page_id = ? AND l.locale = ?', [$id, 'fr']);
        self::assertIsArray($page);
        $placements = json_decode((string) $page['contents'], true, 32, JSON_THROW_ON_ERROR);
        $fields = json_decode((string) $page['fields'], true, 32, JSON_THROW_ON_ERROR);
        self::assertSame(hash('sha256', PublicationDrafts::json([$fields, $placements])), $page['digest']);
        $blocks = [];

        foreach ($placements as &$placement) {
            $content = $db->fetchAssociative('SELECT blocks,digest FROM content_snapshot WHERE id = ?', [$placement['snapshotId']]);
            self::assertIsArray($content);
            self::assertSame(hash('sha256', (string) $content['blocks']), $content['digest']);
            $blocks[] = (string) $content['blocks'];
            unset($placement['snapshotId']);
        }unset($placement);

        return ['fields' => (string) $page['fields'], 'contents' => $placements, 'blocks' => $blocks];
    }
}
