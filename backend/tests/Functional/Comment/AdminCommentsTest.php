<?php

declare(strict_types=1);

namespace App\Tests\Functional\Comment;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Comment\Application\SubmitComment;
use App\Core\Comment\Domain\CommentStatus;
use App\Core\Comment\Infrastructure\Persistence\CommentWrite;
use App\Core\Identity\Domain\Profile;
use App\Core\Shared\Application\ModuleStates;
use App\Core\Shared\Application\Transaction;
use App\Core\Shared\Domain\AccountName;
use App\Tests\Support\CommentApiFixture;
use App\Tests\Support\StaffAccounts;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Lock\Store\InMemoryStore;
use Symfony\Component\Uid\Uuid;

#[Group('critical')]
#[Group('content-v4')]
final class AdminCommentsTest extends ApiTestCase
{
    use CommentApiFixture;
    use StaffAccounts;

    public function testApproveReplyAndHideTheWholeThreadWithoutChangingTheReply(): void
    {
        $this->login();
        $comment = $this->comment('private-pending-canary');
        $listing = $this->client->request('GET', '/api/admin/comments');
        self::assertSame(200, $listing->getStatusCode());
        self::assertStringContainsString('no-store', $listing->getHeaders()['cache-control'][0]);
        self::assertSame(1, $listing->toArray()['counts']['pending']);
        self::assertSame('private-address-canary@example.invalid', $listing->toArray()['items'][0]['email']);
        self::assertArrayNotHasKey('contentHash', $listing->toArray()['items'][0]);
        self::assertSame([], $this->client->request('GET', $this->listUrl())->toArray()['items']);
        $changed = $this->bulk('approve', [['id' => $comment->id, 'status' => 'pending']]);
        self::assertSame([true], array_column($changed, 'changed'));
        $reply = $this->client->request('POST', '/api/admin/comments/' . $comment->id . '/replies', [
            'headers' => ['Origin' => 'http://localhost'],
            'json'    => ['message' => '<script>A team reply</script>', 'as' => 'site', 'status' => 'approved'],
        ]);
        self::assertSame(201, $reply->getStatusCode());
        $thread = $this->client->request('GET', $this->listUrl())->toArray()['items'][0];
        self::assertSame('private-pending-canary', $thread['message']);
        self::assertSame('<script>A team reply</script>', $thread['replies'][0]['message']);
        self::assertSame('team', $thread['replies'][0]['kind']);
        $name = $this->db->fetchOne('SELECT site_name FROM settings');
        self::assertSame($name, $thread['replies'][0]['name']);
        self::assertSame([true], array_column($this->bulk('unapprove', [['id' => $comment->id, 'status' => 'approved']]), 'changed'));
        self::assertSame([], $this->client->request('GET', $this->listUrl())->toArray()['items']);
        self::assertSame('approved', $this->db->fetchOne('SELECT status FROM post_comment WHERE id = ?', [$reply->toArray()['id']]));
        $detail = $this->client->request('GET', '/api/admin/comments/' . $comment->id)->toArray();
        self::assertCount(2, $detail['thread']);
        self::assertSame('Moderator', $detail['comment']['statusBy']);
    }

    public function testBulkDoesNotRetryStaleStatesAndRestoreAndDeletionPreserveData(): void
    {
        $this->login();
        $one = $this->comment('First approved comment', CommentStatus::Approved);
        $two = $this->comment('Second pending comment');
        $items = [
            ['id' => $one->id, 'status' => 'pending'],
            ['id' => $two->id, 'status' => 'pending'],
            ['id' => Uuid::v7()->toRfc4122(), 'status' => 'pending'],
        ];
        $results = $this->bulk('trash', $items);
        self::assertSame([false, true, false], array_column($results, 'changed'));
        self::assertSame(['state_conflict', null, 'unknown'], array_column($results, 'reason'));
        self::assertSame('approved', $this->db->fetchOne('SELECT status FROM post_comment WHERE id = ?', [$one->id]));
        $this->bulk('trash', [['id' => $one->id, 'status' => 'approved']]);
        $this->bulk('restore', [['id' => $one->id, 'status' => 'trash']]);
        self::assertSame('pending', $this->db->fetchOne('SELECT status FROM post_comment WHERE id = ?', [$one->id]));
        $this->bulk('trash', [['id' => $one->id, 'status' => 'pending']]);
        $reply = $this->comment('Preserved reply', CommentStatus::Approved, $one->id);
        self::assertTrue($this->bulk('delete', [['id' => $one->id, 'status' => 'trash']])[0]['changed']);
        self::assertFalse($this->db->fetchOne('SELECT id FROM post_comment WHERE id = ?', [$one->id]));
        self::assertNull($this->db->fetchOne('SELECT parent_id FROM post_comment WHERE id = ?', [$reply->id]));
        self::assertSame('Preserved reply', $this->db->fetchOne('SELECT message FROM post_comment WHERE id = ?', [$reply->id]));
    }

    public function testOriginPermissionsAndModuleOffRefuseWithoutChangingRows(): void
    {
        $comment = $this->comment('permission-canary');
        $items = [['id' => $comment->id, 'status' => 'pending']];

        foreach ([Profile::Contact, Profile::Customer] as $profile) {
            $id = self::staff($profile->value . '@example.invalid', profiles: [$profile]);
            self::signInAs($this->client, $id);
            $response = $this->client->request('GET', '/api/admin/comments');
            self::assertSame(403, $response->getStatusCode());
            self::assertStringNotContainsString('permission-canary', $response->getContent(false));
        }
        $this->login(Profile::Editorial);
        $foreign = $this->client->request('POST', '/api/admin/comments/bulk', [
            'headers' => ['Origin' => 'https://foreign.invalid'], 'json' => ['action' => 'approve', 'items' => $items],
        ]);
        self::assertSame(403, $foreign->getStatusCode());
        self::assertSame('pending', $this->db->fetchOne('SELECT status FROM post_comment WHERE id = ?', [$comment->id]));
        $this->bulk('trash', $items);
        self::getContainer()->get(ModuleStates::class)->save('comments', false);
        self::assertSame(200, $this->client->request('GET', '/api/admin/comments?view=trash')->getStatusCode());
        self::assertSame('forbidden', $this->bulk('restore', [['id' => $comment->id, 'status' => 'trash']])[0]['reason']);
        self::assertTrue($this->bulk('delete', [['id' => $comment->id, 'status' => 'trash']])[0]['changed']);
        self::assertFalse($this->db->fetchOne('SELECT id FROM post_comment WHERE id = ?', [$comment->id]));
    }

    public function testFiltersCountsPendingReplyAndPostGoneAreObserved(): void
    {
        $id = $this->login();
        $name = str_repeat('李', AccountName::MAX_LENGTH);
        $this->db->update('app_user', ['display_name' => $name], ['id' => $id]);
        $root = $this->comment('searchable-needle');
        $this->comment('Other comment', CommentStatus::Spam);
        $page = $this->client->request('GET', '/api/admin/comments?search=needle&author=guest&language=en')->toArray();
        self::assertSame(1, $page['total']);
        self::assertSame(0, $page['counts']['spam']);
        $url = '/api/admin/comments/' . $root->id . '/replies';
        $body = ['message' => 'Own name reply', 'as' => 'own', 'status' => 'pending', 'approve' => true];
        $response = $this->client->request('POST', $url, ['headers' => ['Origin' => 'http://localhost'], 'json' => $body]);
        self::assertSame(201, $response->getStatusCode());
        $reply = $this->db->fetchAssociative('SELECT author_name,status_by,parent_id FROM post_comment WHERE id = ?', [$response->toArray()['id']]);
        self::assertSame(['author_name' => $name, 'status_by' => $id, 'parent_id' => $root->id], $reply);
        $this->db->update('page', ['trashed' => true], ['id' => $this->post], ['trashed' => \Doctrine\DBAL\Types\Types::BOOLEAN]);
        self::assertTrue($this->client->request('GET', '/api/admin/comments/' . $root->id)->toArray()['comment']['postGone']);
        self::assertSame('post_gone', $this->bulk('unapprove', [['id' => $root->id, 'status' => 'approved']])[0]['reason']);
    }

    public function testWrongActionNamesCannotPerformAnotherTransitionAndStaleRepliesWriteNothing(): void
    {
        $this->login();
        $approved = $this->comment('Approved source', CommentStatus::Approved);
        $spam = $this->comment('Spam source', CommentStatus::Spam);
        $trash = $this->comment('Trash source', CommentStatus::Trash);

        foreach ([['not_spam', $approved], ['restore', $spam], ['spam', $trash]] as [$action, $comment]) {
            $item = ['id' => $comment->id, 'status' => $comment->status()->value];
            self::assertSame('state_conflict', $this->bulk($action, [$item])[0]['reason']);
            $status = $this->db->fetchOne('SELECT status FROM post_comment WHERE id = ?', [$comment->id]);
            self::assertSame($item['status'], $status);
        }
        $url = '/api/admin/comments/' . $approved->id . '/replies';
        $response = $this->client->request('POST', $url, [
            'headers' => ['Origin' => 'http://localhost'],
            'json'    => ['message' => 'Must not be stored', 'status' => 'pending', 'approve' => true],
        ]);
        self::assertSame(409, $response->getStatusCode());
        self::assertSame(0, (int) $this->db->fetchOne('SELECT COUNT(*) FROM post_comment WHERE parent_id = ?', [$approved->id]));
        self::assertSame('approved', $this->db->fetchOne('SELECT status FROM post_comment WHERE id = ?', [$approved->id]));
    }

    public function testInvalidReplyInputCannotCreateAnAttributedReply(): void
    {
        $this->login();
        $comment = $this->comment('Approved parent', CommentStatus::Approved);
        $url = '/api/admin/comments/' . $comment->id . '/replies';
        $body = ['message' => 'x', 'status' => 'approved'];
        $options = ['headers' => ['Origin' => 'http://localhost'], 'json' => $body];
        self::assertSame(422, $this->client->request('POST', $url, $options)->getStatusCode());
        $options['json'] = ['message' => 'A valid reply', 'status' => 'approved', 'authorName' => 'Forged author'];
        self::assertSame(422, $this->client->request('POST', $url, $options)->getStatusCode());
        $count = $this->db->fetchOne('SELECT COUNT(*) FROM post_comment WHERE parent_id = ?', [$comment->id]);
        self::assertSame(0, (int) $count);
    }

    public function testOwnAttributionExplainsAMissingDisplayNameAndWritesNothing(): void
    {
        $id = $this->login();
        $this->db->update('app_user', ['display_name' => null], ['id' => $id]);
        $root = $this->comment('Approved source', CommentStatus::Approved);
        $response = $this->client->request('POST', '/api/admin/comments/' . $root->id . '/replies', [
            'headers' => ['Origin' => 'http://localhost'],
            'json'    => ['message' => 'Keep this draft', 'as' => 'own', 'status' => 'approved'],
        ]);
        self::assertSame(422, $response->getStatusCode());
        self::assertSame([['field' => 'as', 'code' => 'display_name_required']], $response->toArray(false)['violations']);
        self::assertSame(0, (int) $this->db->fetchOne('SELECT COUNT(*) FROM post_comment WHERE parent_id = ?', [$root->id]));
    }

    public function testABusyCommentFenceReturnsRetryable503AndPreservesThePendingRow(): void
    {
        $this->login();
        $root = $this->comment('Pending during worker activity');
        $store = new InMemoryStore();
        $locks = new LockFactory($store);
        $container = self::getContainer();
        $container->set(CommentWrite::class, new CommentWrite(
            $container->get(Transaction::class),
            $locks,
        ));
        $held = $locks->createLock(SubmitComment::LOCK);
        self::assertTrue($held->acquire());

        try {
            $response = $this->client->request('POST', '/api/admin/comments/bulk', [
                'headers' => ['Origin' => 'http://localhost'],
                'json'    => ['action' => 'approve', 'items' => [['id' => $root->id, 'status' => 'pending']]],
            ]);
            self::assertSame(503, $response->getStatusCode());
            self::assertSame('1', $response->getHeaders(false)['retry-after'][0]);
            self::assertSame('store_unavailable', $response->toArray(false)['code']);
            self::assertSame('pending', $this->db->fetchOne('SELECT status FROM post_comment WHERE id = ?', [$root->id]));
        } finally {
            $held->release();
        }
        self::assertTrue($this->bulk('approve', [['id' => $root->id, 'status' => 'pending']])[0]['changed']);
    }

    private function login(Profile $profile = Profile::Admin): string
    {
        $id = self::staff(Uuid::v7()->toRfc4122() . '@example.invalid', profiles: [$profile]);
        $this->db->update('app_user', ['display_name' => 'Moderator'], ['id' => $id]);
        self::signInAs($this->client, $id);

        return $id;
    }

    /** @param list<array{id: string, status: string}> $items
     * @return list<array{id: string, changed: bool, reason: ?string}>
     */
    private function bulk(string $action, array $items): array
    {
        $response = $this->client->request('POST', '/api/admin/comments/bulk', [
            'headers' => ['Origin' => 'http://localhost'], 'json' => ['action' => $action, 'items' => $items],
        ]);
        self::assertSame(200, $response->getStatusCode());

        return $response->toArray()['items'];
    }
}
