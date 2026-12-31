<?php

declare(strict_types=1);

namespace App\Tests\Functional\Site;

use ApiPlatform\Metadata\Get;
use App\Core\Content\Application\ContentDashboard;
use App\Core\Site\Application\ReadContent;
use App\Tests\Support\ContentSummaryPostsContract;
use PHPUnit\Framework\Attributes\Group;

#[Group('critical')]
final class ContentSummaryPostsV3Test extends ContentSummaryPostsContract
{
    public function testSummaryCountsTheLinkedPostsPopulationAndExcludesTrash(): void
    {
        $client = $this->summaryClient();
        self::getContainer()->get(\App\Core\Site\Infrastructure\Persistence\NavigationSeeder::class)->seed();
        $draft = $this->post($client, 'private-summary-draft');
        $published = $this->post($client, 'summary-published', 'published');
        $trash = $this->post($client, 'summary-trash');
        $response = $client->request('POST', '/api/admin/blog/posts/' . $trash['id'] . '/trash', ['json' => ['version' => $trash['version']]]);
        self::assertSame(200, $response->getStatusCode(), $response->getContent(false));
        $before = $this->storedPosts();
        $selected = self::getContainer()->get(ContentDashboard::class)->read() ?? self::getContainer()->get(ReadContent::class)->summary();
        $response = $client->request('GET', '/api/admin/content-summary');
        self::assertSame(200, $response->getStatusCode());
        self::assertStringContainsString('no-store', $response->getHeaders()['cache-control'][0]);
        $summary = $response->toArray();
        self::assertSame(['pages', 'posts', 'truncated', 'recent'], array_keys($summary));
        self::assertSame(['published' => 1, 'draft' => 1, 'scheduled' => 0, 'expired' => 0, 'notPlaced' => 1], $summary['posts']);
        self::assertSame($selected['pages'], $summary['pages']);
        self::assertSame($selected['recent'], $summary['recent']);
        self::assertFalse($summary['truncated']);
        self::assertSame($before, $this->storedPosts(), 'Reading the summary must not change stored posts.');

        foreach (['draft' => $draft['id'], 'published' => $published['id']] as $state => $id) {
            $list = $client->request('GET', '/api/admin/content?kind=post&status=' . $state)->toArray();
            self::assertSame($list['total'], $summary['posts'][$state]);
            self::assertSame([$id], array_column($list['items'], 'id'));
        }
        self::assertSame([$trash['id']], array_column($client->request('GET', '/api/admin/content?kind=post&status=trash')->toArray()['items'], 'id'));
    }

    public function testPostKindIsFilteredBeforeTheCapAndTruncationIsComposed(): void
    {
        $client = $this->summaryClient();
        $post = $this->post($client, 'oldest-post');
        $this->post($client, 'newer-page', kind: 'page');
        $this->post($client, 'newest-page', kind: 'page');
        [$provider, $read] = $this->cappedSummary();
        $summary = get_object_vars($provider->provide(new Get()));
        self::assertSame(1, $summary['posts']['draft'], 'Newer pages must not consume the Posts cap.');
        self::assertSame([$post['id']], array_column($read->list(kind: 'post')['items'], 'id'));
        self::assertTrue($summary['truncated'], 'Keep truncation from the selected page/recent source.');

        $this->post($client, 'second-post');
        $this->post($client, 'third-post');
        $list = $read->list(kind: 'post');
        self::assertTrue($list['truncated']);
        $summary = get_object_vars($provider->provide(new Get()));
        self::assertSame($list['total'], $summary['posts']['draft']);
        self::assertSame(2, $summary['posts']['draft']);
        self::assertTrue($summary['truncated'], 'A truncated Posts index must propagate to the summary.');
    }
}
