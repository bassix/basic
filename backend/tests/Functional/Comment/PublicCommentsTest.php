<?php

declare(strict_types=1);

namespace App\Tests\Functional\Comment;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Comment\Application\CommentPolicy;
use App\Core\Comment\Application\ReadComments;
use App\Core\Comment\Domain\AuthorKind;
use App\Core\Comment\Domain\CommentStatus;
use App\Core\Shared\Application\ModuleStates;
use App\Tests\Support\CommentApiFixture;
use App\Tests\Support\ContentV4Kernel;
use Doctrine\DBAL\Types\Types;
use PHPUnit\Framework\Attributes\Group;

#[Group('critical')]
#[Group('content-v4')]
final class PublicCommentsTest extends ApiTestCase
{
    use CommentApiFixture;

    public function testOnlyApprovedThreadsArePublicAndPrivateCanariesNeverLeaveTheApi(): void
    {
        $pending = $this->comment('private-pending-canary');
        $this->comment('private-spam-canary', CommentStatus::Spam);
        $this->comment('private-trash-canary', CommentStatus::Trash);
        $this->comment('private-customer-canary', kind: AuthorKind::Customer);
        $this->comment('private-hidden-reply-canary', CommentStatus::Approved, $pending->id);
        $root = $this->comment('<script>public text stays text</script>', CommentStatus::Approved);
        $this->comment('Public team reply', CommentStatus::Approved, $root->id, AuthorKind::Team);
        $response = $this->client->request('GET', $this->listUrl());
        self::assertSame(200, $response->getStatusCode());
        $data = $response->toArray();
        self::assertSame(['state', 'count', 'page', 'pages', 'items'], array_keys($data));
        self::assertSame(['open', 2, 1, 1], [$data['state'], $data['count'], $data['page'], $data['pages']]);
        self::assertSame(['id', 'name', 'kind', 'createdAt', 'edited', 'message', 'replies'], array_keys($data['items'][0]));
        self::assertSame('guest', $data['items'][0]['kind'], 'The name Team grants no badge.');
        self::assertSame('<script>public text stays text</script>', $data['items'][0]['message']);
        self::assertSame('team', $data['items'][0]['replies'][0]['kind']);
        self::assertFalse($data['items'][0]['edited']);

        foreach (['pending', 'spam', 'trash', 'customer', 'hidden-reply', 'address', 'account'] as $field) {
            $canary = 'private-' . $field . '-canary';

            foreach ([$canary, base64_encode($canary), strrev($canary)] as $variant) {
                self::assertStringNotContainsString($variant, $response->getContent());
            }
        }
        $headers = $response->getHeaders();
        self::assertStringContainsString('public', $headers['cache-control'][0]);
        self::assertStringContainsString('max-age=60', $headers['cache-control'][0]);
        self::assertStringContainsString('no-cache', $headers['cache-control'][0]);
        self::assertContains('Accept', $headers['vary']);
        self::assertNotContains('Cookie', $headers['vary']);
        self::assertNotContains('Authorization', $headers['vary']);
        self::assertArrayNotHasKey('set-cookie', $headers);
        self::assertSame(304, $this->client->request('GET', $this->listUrl(), [
            'headers' => ['If-None-Match' => $headers['etag'][0]],
        ])->getStatusCode());

        $this->db->update('post_comment', ['status' => 'pending'], ['id' => $root->id]);
        $hidden = $this->client->request('GET', $this->listUrl());
        self::assertSame(0, $hidden->toArray()['count']);
        self::assertNotSame($headers['etag'][0], $hidden->getHeaders()['etag'][0]);
        self::assertSame([], $hidden->toArray()['items']);
    }

    public function testPaginationCountsRepliesButPagesTwentyThreadsInFourQueries(): void
    {
        $ids = [];

        for ($i = 0; $i < 21; ++$i) {
            $ids[] = $this->comment('Comment ' . $i, CommentStatus::Approved)->id;
        }
        $this->comment('Reply', CommentStatus::Approved, $ids[0]);
        self::assertInstanceOf(ContentV4Kernel::class, self::$kernel);
        $counter = self::$kernel->queryCounter();
        $read = self::getContainer()->get(ReadComments::class);
        $before = $counter->queries;
        $page = $read($this->post, 'en', 1);
        self::assertLessThanOrEqual(4, $counter->queries - $before);
        self::assertSame(22, $page->count);
        self::assertSame(2, $page->pages);
        self::assertSame(1, $page->page);
        self::assertSame(\array_slice($ids, 0, 20), array_column($page->items, 'id'));
        $before = $counter->queries;
        $last = $this->client->request('GET', $this->listUrl(2))->toArray();
        self::assertLessThanOrEqual(4, $counter->queries - $before, 'The HTTP module gate is included.');
        self::assertSame([$ids[20]], array_column($last['items'], 'id'));
        $beyond = $this->client->request('GET', $this->listUrl(3));
        self::assertSame(404, $beyond->getStatusCode());
        self::assertSame(404, $this->client->request('GET', $this->listUrl(0))->getStatusCode());
    }

    public function testClosedAndCustomerAudienceKeepTheSamePublicListAndHiddenPostsAre404(): void
    {
        $this->comment('Still public', CommentStatus::Approved);
        self::getContainer()->set(CommentPolicy::class, new CommentPolicy(customersOnly: true));
        self::assertSame('customers', $this->client->request('GET', $this->listUrl())->toArray()['state']);
        $this->db->update('page', ['comments_open' => false], ['id' => $this->post], ['comments_open' => Types::BOOLEAN]);
        $closed = $this->client->request('GET', $this->listUrl())->toArray();
        self::assertSame('closed', $closed['state']);
        self::assertSame(1, $closed['count']);
        self::assertSame(404, $this->client->request('GET', '/api/comments?post=' . $this->post . '&locale=fr')->getStatusCode());

        foreach (['trashed' => true, 'published_at' => null] as $column => $value) {
            $this->db->update('page', [$column => $value], ['id' => $this->post], [
                'trashed'      => Types::BOOLEAN,
                'published_at' => Types::DATETIME_IMMUTABLE,
            ]);
            self::assertSame(404, $this->client->request('GET', $this->listUrl())->getStatusCode());
        }
        self::getContainer()->get(ModuleStates::class)->save('comments', false);
        self::assertSame(404, $this->client->request('GET', $this->listUrl())->getStatusCode());
    }
}
