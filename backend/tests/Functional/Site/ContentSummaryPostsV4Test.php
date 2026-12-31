<?php

declare(strict_types=1);

namespace App\Tests\Functional\Site;

use ApiPlatform\Metadata\Get;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Content\Application\ContentDashboard;
use App\Core\Content\Application\DevelopmentPages;
use App\Core\Site\Application\PageStore;
use App\Tests\Support\ContentSummaryPostsContract;
use App\Tests\Support\ContentV4Kernel;
use Doctrine\DBAL\Connection;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\HttpKernel\KernelInterface;

#[Group('content-v4')]
#[Group('critical')]
final class ContentSummaryPostsV4Test extends ContentSummaryPostsContract
{
    private const array COUNTS = ['published' => 1, 'draft' => 1, 'scheduled' => 0, 'expired' => 0, 'notPlaced' => 0];

    public function testLegacyPostPublicationLeavesV4PostsAndManagedPagesUnchanged(): void
    {
        $client = $this->summaryClient();
        $this->population($client);
        $pages = self::getContainer()->get(PageStore::class);
        $before = $pages->all();
        $post = $this->post($client, 'legacy-publication');
        $response = $client->request('POST', '/api/admin/blog/posts/' . $post['id'] . '/publish', ['json' => new \stdClass()]);
        self::assertSame(200, $response->getStatusCode(), $response->getContent(false));
        self::assertSame([], $response->toArray()['paths'] ?? []);
        self::assertSame(422, $client->request('POST', '/api/admin/blog/posts/' . $post['id'] . '/publish', ['json' => ['placementOnly' => true]])->getStatusCode());
        self::assertEqualsCanonicalizing($before, $pages->all());
        self::assertSame(self::COUNTS, $client->request('GET', '/api/admin/content-summary')->toArray()['posts']);
    }

    public function testSummaryCountsTheLinkedPostsPopulationAndExcludesTrash(): void
    {
        $client = $this->summaryClient();
        $ids = $this->population($client);
        $this->post($client, 'legacy-published', 'published');
        $before = $this->storedPosts();
        $selected = self::getContainer()->get(ContentDashboard::class)->read();
        self::assertNotNull($selected);
        $response = $client->request('GET', '/api/admin/content-summary');
        self::assertSame(200, $response->getStatusCode());
        self::assertStringContainsString('no-store', $response->getHeaders()['cache-control'][0]);
        $summary = $response->toArray();
        self::assertSame(['pages', 'posts', 'truncated', 'recent'], array_keys($summary));
        self::assertSame(self::COUNTS, $summary['posts']);
        self::assertSame($selected['pages'], $summary['pages']);
        self::assertSame($selected['recent'], $summary['recent']);
        self::assertFalse($summary['truncated']);
        self::assertSame($before, $this->storedPosts(), 'Reading the summary must not change stored posts.');

        foreach (['draft', 'published', 'scheduled', 'expired'] as $state) {
            $list = $client->request('GET', '/api/admin/pages?type=post&state=' . $state)->toArray();
            self::assertSame($list['total'], $summary['posts'][$state]);
            self::assertSame(isset($ids[$state]) ? [$ids[$state]] : [], array_column($list['items'], 'id'));
        }
        self::assertSame([$ids['trash']], array_column($client->request('GET', '/api/admin/pages?type=post&status=trash')->toArray()['items'], 'id'));
    }

    public function testLegacyIndexCapDoesNotTruncatePagePosts(): void
    {
        $client = $this->summaryClient();
        $this->population($client);

        foreach (['post', 'page'] as $kind) {
            foreach (['first', 'second', 'third'] as $prefix) {
                $this->post($client, $prefix . '-' . $kind, kind: $kind);
            }
        }
        [$provider] = $this->cappedSummary();
        $summary = get_object_vars($provider->provide(new Get()));
        self::assertSame(self::COUNTS, $summary['posts']);
        self::assertFalse($summary['truncated']);
    }

    protected function canary(Client $client): string
    {
        return $this->population($client)['draft'];
    }

    /** @return array<string, list<array<string, mixed>>> */
    protected function storedPosts(): array
    {
        $db = self::getContainer()->get(Connection::class);

        return parent::storedPosts() + [
            'pages'     => $db->fetchAllAssociative('SELECT * FROM page ORDER BY id'),
            'titles'    => $db->fetchAllAssociative('SELECT * FROM page_translation ORDER BY page_id, locale'),
            'languages' => $db->fetchAllAssociative('SELECT * FROM page_language_state ORDER BY page_id, locale'),
        ];
    }

    /** @param array<array-key, mixed> $options */
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new ContentV4Kernel('test', true);
    }

    /** @return array<string, string> */
    private function population(Client $client): array
    {
        self::getContainer()->get(DevelopmentPages::class)->load();
        $listing = $client->request('POST', '/api/admin/pages', ['json' => ['type' => 'listing', 'listingType' => 'blog', 'entry' => ['root' => 'nav:main', 'parentId' => null], 'translations' => [['locale' => 'en', 'title' => 'Journal', 'slug' => 'journal', 'slugAutomatic' => false]], 'contents' => []]]);
        self::assertSame(201, $listing->getStatusCode(), $listing->getContent(false));
        $ids = [];

        foreach (['draft' => 'private-summary-canary', 'published' => 'live-story', 'trash' => 'deleted-story'] as $state => $title) {
            $response = $client->request('POST', '/api/admin/pages', ['json' => ['type' => 'post', 'entry' => ['root' => 'nav:main', 'parentId' => $listing->toArray()['entryId']], 'translations' => [['locale' => 'en', 'title' => $title, 'slug' => $title, 'slugAutomatic' => false]], 'contents' => [['new' => ['name' => $title, 'type' => 'section', 'blocks' => [['type' => 'text', 'translations' => ['en' => ['body' => 'Story body.']]]]]]]]]);
            self::assertSame(201, $response->getStatusCode(), $response->getContent(false));
            $ids[$state] = $response->toArray()['id'];
        }
        $url = '/api/admin/pages/' . $ids['published'];
        $check = $client->request('GET', $url . '/publication-check?locale=en')->toArray();
        $revision = array_column($client->request('GET', $url . '/languages')->toArray()['languages'], 'version', 'locale')['en'];
        $publish = $client->request('POST', $url . '/languages/en/state', ['json' => ['to' => 'published', 'revision' => $revision, 'checkRevision' => $check['checkRevisions']['en']]]);
        self::assertSame(200, $publish->getStatusCode(), $publish->getContent(false));
        $trash = $client->request('POST', '/api/admin/pages/' . $ids['trash'] . '/trash', ['json' => ['publicationRevision' => $client->request('GET', '/api/admin/pages/' . $ids['trash'])->toArray()['publicationRevision'], 'version' => 1]]);
        self::assertSame(200, $trash->getStatusCode(), $trash->getContent(false));

        return $ids;
    }
}
