<?php

declare(strict_types=1);

namespace App\Tests\Functional\Comment;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Comment\Application\CommentPolicy;
use App\Core\Comment\Domain\AuthorKind;
use App\Core\Comment\Domain\CommentStatus;
use App\Core\Content\Application\CommentPosts;
use App\Core\Identity\Application\AccountComments;
use App\Core\Identity\Application\AccountErasureLock;
use App\Core\Identity\Application\LiveOwnAccount;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Identity\Application\SaveAccessChange;
use App\Core\Identity\Application\SubmitOwnComment;
use App\Core\Identity\Application\Users;
use App\Core\Identity\Domain\Profile;
use App\Core\Identity\Domain\User;
use App\Core\Shared\Application\AntiSpam\ChallengeCheck;
use App\Core\Shared\Application\AntiSpam\ChallengeVerifier;
use App\Core\Shared\Application\AntiSpam\ClientKey;
use App\Core\Shared\Application\AntiSpam\Submission;
use App\Core\Shared\Application\ModuleSettings;
use App\Core\Shared\Application\ModuleStates;
use App\Core\Shared\Domain\AccountName;
use App\Tests\Support\CommentApiFixture;
use App\Tests\Support\FixedAntiSpamSettings;
use App\Tests\Support\SpyPasswordHasher;
use App\Tests\Support\StaffAccounts;
use Doctrine\DBAL\Types\Types;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\TestWith;
use Symfony\Component\Lock\Exception\LockConflictedException;
use Symfony\Component\Lock\Key;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Lock\PersistingStoreInterface;
use Symfony\Component\Lock\Store\InMemoryStore;
use Symfony\Component\Security\Core\Exception\AuthenticationCredentialsNotFoundException;
use Symfony\Contracts\HttpClient\ResponseInterface;

#[Group('critical')]
#[Group('content-v4')]
final class CustomerCommentTest extends ApiTestCase
{
    use CommentApiFixture {
        setUp as private setUpComments;
    }
    use StaffAccounts;

    #[\Override]
    protected function setUp(): void
    {
        $this->setUpComments();
        self::getContainer()->set(PasswordHasher::class, new SpyPasswordHasher());
    }

    public function testPublishedPostUsesTheStoredCommentAudience(): void
    {
        $container = self::getContainer();
        $container->get(ModuleStates::class)->save('customers', true);
        $posts = $container->get(CommentPosts::class);
        self::assertFalse($posts->find($this->post, 'en')?->customersOnly);
        $container->get(ModuleSettings::class)->save('comments', ['customersOnly' => true]);
        self::assertTrue($posts->find($this->post, 'en')?->customersOnly);
    }

    public function testSubmissionWaitsForErasureAndRechecksTheAccountBeforeAttachingAComment(): void
    {
        $id = $this->customer();
        $container = self::getContainer();
        $compiledSubmit = $container->get(SubmitOwnComment::class);
        $compiledErase = $container->get(AccountErasureLock::class);
        // Pin compiled wiring too: equal resource names in different stores do not exclude each other.
        $submitFactory = new \ReflectionProperty(SubmitOwnComment::class, 'locks');
        $eraseFactory = new \ReflectionProperty(AccountErasureLock::class, 'locks');
        self::assertTrue(
            $eraseFactory->getValue($compiledErase) === $submitFactory->getValue($compiledSubmit),
            'Submission and erasure must share the database account lock factory.',
        );

        $shared = new InMemoryStore();
        $store = self::createMock(PersistingStoreInterface::class);
        $store->expects(self::atLeastOnce())->method('save')->willReturnCallback(static function (Key $key) use ($shared): void {
            try {
                $shared->save($key);
            } catch (LockConflictedException) {
                // Yield exactly at the contested acquisition; erasure finishes before this attempt resumes.
                \Fiber::suspend('account-locked');
                $shared->save($key);
            }
        });
        $store->method('delete')->willReturnCallback($shared->delete(...));
        $store->method('exists')->willReturnCallback($shared->exists(...));
        $store->method('putOffExpiration')->willReturnCallback($shared->putOffExpiration(...));
        $locks = new LockFactory($store);
        $users = $container->get(Users::class);
        $user = $users->byId($id) ?? throw new \LogicException('Missing customer.');
        $submit = new SubmitOwnComment($container->get(LiveOwnAccount::class), $container->get(AccountComments::class), $locks);
        $submission = Submission::fromPayload('comment', '192.0.2.1', $this->payload());
        $waiting = new \Fiber(static function () use ($submit, $user, $submission): string {
            try {
                $submit($user->id, $user->securityVersion(), $submission);

                return 'submitted';
            } catch (AuthenticationCredentialsNotFoundException) {
                return 'account-ended';
            }
        });
        $erase = new AccountErasureLock($users, $container->get(ClientKey::class), $locks);
        $erase->within($id, function (?User $live) use ($waiting, $container): void {
            self::assertInstanceOf(User::class, $live);
            self::assertSame('account-locked', $waiting->start());
            $container->get(SaveAccessChange::class)->remove($live);
        });
        $waiting->resume();
        self::assertSame('account-ended', $waiting->getReturn());
        self::assertNull($users->byId($id));
        self::assertSame(0, (int) $this->db->fetchOne('SELECT COUNT(*) FROM post_comment'));
    }

    #[TestWith([false])]
    #[TestWith([true])]
    public function testAVerifyingChallengeAdapterAcceptsAValidGuestOrCustomerProof(bool $customer): void
    {
        $verifier = new class() implements ChallengeVerifier {
            public function verify(?string $solution): bool
            {
                return 'verified-comment-proof' === $solution;
            }
        };
        self::getContainer()->set(ChallengeCheck::class, new ChallengeCheck($verifier, new FixedAntiSpamSettings(challenge: 'all')));

        if ($customer) {
            $this->customer();
        }
        $request = fn (string $proof): ResponseInterface => $customer
            ? $this->submit(['challenge' => $proof])
            : $this->client->request('POST', '/api/comments/submissions', ['json' => $this->payload(['challenge' => $proof])]);
        self::assertSame(422, $request('invalid')->getStatusCode());
        self::assertSame(0, (int) $this->db->fetchOne('SELECT COUNT(*) FROM post_comment'));
        self::assertSame(202, $request('verified-comment-proof')->getStatusCode());
        self::assertSame('pending', $this->db->fetchOne('SELECT status FROM post_comment'));
    }

    public function testSessionProfileAndExactOriginRefusalsNeverStoreAComment(): void
    {
        self::assertSame(401, $this->submit()->getStatusCode());
        self::signInAs($this->client, self::staff('staff@example.org'));
        self::assertSame(403, $this->submit()->getStatusCode());
        $id = $this->customer();

        foreach (['https://foreign.invalid', 'http://localhost:81', 'null', ''] as $origin) {
            $response = $this->client->request('POST', '/api/account/comments', [
                'headers' => ['Origin' => $origin],
                'json'    => $this->payload(),
            ]);
            self::assertSame(403, $response->getStatusCode());
            self::assertStringNotContainsString('guest@example.org', $response->getContent(false));
        }
        $this->db->update('app_user', ['status' => 'deactivated'], ['id' => $id]);
        self::assertSame(401, $this->submit()->getStatusCode());
        self::assertSame(0, (int) $this->db->fetchOne('SELECT COUNT(*) FROM post_comment'));
    }

    public function testTheLiveAccountSuppliesIdentityAndNameWithoutAnEmailOrPublicPendingText(): void
    {
        $id = $this->customer();
        $this->db->update('app_user', ['display_name' => 'Account name'], ['id' => $id]);
        $response = $this->submit(['name' => 'Forged name', 'accountId' => 'foreign-account', 'message' => 'Private customer canary']);
        self::assertSame(202, $response->getStatusCode());
        self::assertSame(['status' => 'accepted'], $response->toArray());
        self::assertStringContainsString('no-store', $response->getHeaders()['cache-control'][0]);
        $row = $this->db->fetchAssociative('SELECT account_id,author_kind,author_name,author_email,status FROM post_comment');
        self::assertSame([
            'account_id'   => $id,
            'author_kind'  => 'customer',
            'author_name'  => 'Account name',
            'author_email' => null,
            'status'       => 'pending',
        ], $row);
        $public = $this->client->request('GET', $this->listUrl());
        self::assertSame([], $public->toArray()['items']);
        self::assertStringNotContainsString('Private customer canary', $public->getContent());
        self::assertStringNotContainsString($id, $public->getContent());
    }

    #[TestWith(['Comment nickname', 'Comment nickname'])]
    #[TestWith(["Jose\u{0301}", 'José'])]
    public function testAnUnnamedAccountUsesACommentOnlyNameAndCustomersOnlyStillAdmitsIt(string $nickname, string $expected): void
    {
        $id = $this->customer();
        self::getContainer()->set(CommentPolicy::class, new CommentPolicy(customersOnly: true));
        self::assertSame(422, $this->submit(['name' => ''])->getStatusCode());
        self::assertSame(202, $this->submit(['name' => $nickname])->getStatusCode());
        self::assertSame($expected, $this->db->fetchOne('SELECT author_name FROM post_comment'));
        self::assertNull($this->db->fetchOne('SELECT display_name FROM app_user WHERE id = ?', [$id]));
        $guest = $this->client->request('POST', '/api/comments/submissions', ['json' => $this->payload()]);
        self::assertSame(403, $guest->getStatusCode());
        self::assertSame(1, (int) $this->db->fetchOne('SELECT COUNT(*) FROM post_comment'));
    }

    #[TestWith(["e\u{0301}"])]
    #[TestWith(["\u{0344}"])]
    public function testTheCompleteAccountNameIsSnapshottedAndSurvivesALaterRename(string $suffix): void
    {
        $id = $this->customer();
        $name = str_repeat('李', AccountName::MAX_LENGTH - mb_strlen($suffix)) . $suffix;
        $this->db->update('app_user', ['display_name' => $name], ['id' => $id]);
        self::assertSame(202, $this->submit(['name' => 'Forged short name'])->getStatusCode());
        self::assertSame($name, $this->db->fetchOne('SELECT display_name FROM app_user WHERE id = ?', [$id]));
        self::assertSame($name, $this->db->fetchOne('SELECT author_name FROM post_comment'));
        $this->db->update('app_user', ['display_name' => 'Later account name'], ['id' => $id]);
        $moderator = self::staff('name-moderator@example.org');
        self::signInAs($this->client, $moderator);
        $listing = $this->client->request('GET', '/api/admin/comments')->toArray();
        self::assertSame($name, $listing['items'][0]['name']);
        $this->db->update('post_comment', ['status' => 'approved'], ['account_id' => $id]);
        $public = $this->client->request('GET', $this->listUrl())->toArray();
        self::assertSame($name, $public['items'][0]['name']);
        self::assertSame('customer', $public['items'][0]['kind']);
    }

    public function testAnOversizedCustomerNicknameIsRejectedWithoutStorage(): void
    {
        $this->customer();
        $response = $this->submit(['name' => str_repeat('李', AccountName::MAX_LENGTH + 1)]);
        self::assertSame(422, $response->getStatusCode());
        self::assertSame([['field' => 'name', 'code' => 'too_long']], $response->toArray(false)['violations']);
        self::assertSame(0, (int) $this->db->fetchOne('SELECT COUNT(*) FROM post_comment'));
    }

    public function testAdmissionVerdictsAndFieldParentAndPostFailuresShareTheVisitorContract(): void
    {
        $this->customer();
        $invalid = [
            ['sig' => 'forged'],
            ['message' => 'x'],
            ['parent' => 42],
        ];

        foreach ($invalid as $changes) {
            self::assertSame(422, $this->submit($changes)->getStatusCode());
        }
        self::assertSame(404, $this->submit(['post' => 'unknown'])->getStatusCode());
        self::assertSame(404, $this->submit(['locale' => 'fr'])->getStatusCode());
        $this->db->update('page', ['comments_open' => false], ['id' => $this->post], ['comments_open' => Types::BOOLEAN]);
        self::assertSame(403, $this->submit()->getStatusCode());
        $this->db->update('page', ['comments_open' => true], ['id' => $this->post], ['comments_open' => Types::BOOLEAN]);
        $payloads = [
            ['hp' => 'filled', 'sig' => 'invalid'],
            self::forge(self::now(), self::now(), 'comment'),
            ['message' => str_repeat('😀', 2000)],
            ['message' => str_repeat('😀', 2000)],
            ['message' => 'See https://one.invalid https://two.invalid https://three.invalid'],
        ];
        $expectedRows = [0, 0, 1, 1, 2];

        foreach ($payloads as $index => $payload) {
            $response = $this->submit($payload);
            self::assertSame(202, $response->getStatusCode());
            self::assertSame(['status' => 'accepted'], $response->toArray());
            self::assertSame($expectedRows[$index], (int) $this->db->fetchOne('SELECT COUNT(*) FROM post_comment'));
        }
        self::assertSame(['pending', 'spam'], $this->db->fetchFirstColumn('SELECT status FROM post_comment ORDER BY id'));
    }

    public function testEitherModuleOffIs404BeforeSessionOrOriginChecks(): void
    {
        $states = self::getContainer()->get(ModuleStates::class);

        foreach (['customers', 'comments'] as $module) {
            $states->save($module, false);
            self::assertSame(404, $this->client->request('POST', '/api/account/comments', [
                'json' => $this->payload(),
            ])->getStatusCode());
            $states->save($module, true);
        }
        $states->save('blog', false);
        $this->customer();
        self::assertSame(404, $this->submit()->getStatusCode());
        self::assertSame(0, (int) $this->db->fetchOne('SELECT COUNT(*) FROM post_comment'));
    }

    public function testTheAccountBudgetCannotBeChangedWithAnEmailOrAClientAddress(): void
    {
        $this->customer();

        for ($attempt = 0; $attempt < 10; ++$attempt) {
            $this->client->getKernelBrowser()->setServerParameter('REMOTE_ADDR', '192.0.2.' . ($attempt + 1));
            self::assertSame(422, $this->submit(['name' => '', 'email' => $attempt . '@example.org'])->getStatusCode());
        }
        $this->client->getKernelBrowser()->setServerParameter('REMOTE_ADDR', '192.0.2.99');
        $limited = $this->submit();
        self::assertSame(429, $limited->getStatusCode());
        self::assertArrayHasKey('retry-after', $limited->getHeaders(false));
        self::assertSame(0, (int) $this->db->fetchOne('SELECT COUNT(*) FROM post_comment'));
    }

    public function testExportContainsOnlyOwnCommentsAndDoesNotDiscloseModerationStates(): void
    {
        $id = $this->customer();

        foreach (CommentStatus::cases() as $status) {
            $comment = $this->comment('Own ' . $status->value, $status, kind: AuthorKind::Customer);
            $this->db->update('post_comment', ['account_id' => $id], ['id' => $comment->id]);
        }
        $this->comment('Other person canary', CommentStatus::Approved, kind: AuthorKind::Customer);
        $response = $this->client->request('GET', '/api/account/export?accountId=private-account-canary');
        self::assertSame(200, $response->getStatusCode());
        $comments = $response->toArray()['comments'];
        self::assertCount(4, $comments);
        self::assertSame(['post', 'language', 'name', 'text', 'created', 'published'], array_keys($comments[0]));
        self::assertSame([false, true, false, false], array_column($comments, 'published'));
        self::assertStringNotContainsString('Other person canary', $response->getContent());
        self::assertStringNotContainsString('"status"', $response->getContent());
        self::assertStringNotContainsString($id, $response->getContent());
        self::getContainer()->get(ModuleStates::class)->save('comments', false);
        $disabled = $this->client->request('GET', '/api/account/export')->toArray()['comments'];
        self::assertCount(4, $disabled);
        self::assertSame([false, false, false, false], array_column($disabled, 'published'));
        $actor = self::staff('exporting-admin@example.org');
        self::signInAs($this->client, $actor);
        $adminExport = $this->client->request('GET', '/api/admin/customers/' . $id . '/export');
        self::assertSame(200, $adminExport->getStatusCode());
        self::assertSame($disabled, $adminExport->toArray()['comments']);
        self::assertStringNotContainsString('Other person canary', $adminExport->getContent());
    }

    public function testClosingKeepsPublishedCommentsAndPermanentDeletionDetachesThemWithoutErasingText(): void
    {
        $id = $this->customer();
        $comment = $this->comment('Published retained text', CommentStatus::Approved, kind: AuthorKind::Customer);
        $this->db->update('post_comment', ['account_id' => $id], ['id' => $comment->id]);
        $closed = $this->client->request('POST', '/api/account/close', [
            'headers' => ['Origin' => 'http://localhost'],
            'json'    => ['password' => self::PASSWORD],
        ]);
        self::assertSame(204, $closed->getStatusCode());
        self::assertSame($id, $this->db->fetchOne('SELECT account_id FROM post_comment WHERE id = ?', [$comment->id]));
        self::assertSame('Published retained text', $this->client->request('GET', $this->listUrl())->toArray()['items'][0]['message']);
        $actor = self::staff('deleting-admin@example.org');
        $this->client->getKernelBrowser()->restart();
        self::signInAs($this->client, $actor);
        $detail = $this->client->request('GET', '/api/admin/customers/' . $id);
        self::assertSame(200, $detail->getStatusCode());
        $customer = $detail->toArray();
        $deleted = $this->client->request('DELETE', '/api/admin/customers/' . $id, [
            'headers' => ['Origin' => 'http://localhost'],
            'json'    => ['version' => $customer['version']],
        ]);
        self::assertSame(204, $deleted->getStatusCode());
        self::assertSame(0, (int) $this->db->fetchOne('SELECT COUNT(*) FROM app_user WHERE id = ?', [$id]));
        $row = $this->db->fetchAssociative('SELECT account_id,author_name,message,status FROM post_comment WHERE id = ?', [$comment->id]);
        self::assertSame([
            'account_id'  => null,
            'author_name' => 'Former customer',
            'message'     => 'Published retained text',
            'status'      => 'approved',
        ], $row);
        self::assertSame('Former customer', $this->client->request('GET', $this->listUrl())->toArray()['items'][0]['name']);
    }

    /** @return list<string> */
    protected function enabledCommentModules(): array
    {
        return ['comments', 'customers'];
    }

    private function customer(): string
    {
        $id = self::staff('customer-canary@example.org', profiles: [Profile::Customer]);
        self::signInAs($this->client, $id);

        return $id;
    }

    /** @param array<string, mixed> $changes */
    private function submit(array $changes = []): ResponseInterface
    {
        $payload = $this->payload();
        unset($payload['email']);
        $payload = array_replace($payload, $changes);

        return $this->client->request('POST', '/api/account/comments', [
            'headers' => ['Origin' => 'http://localhost'],
            'json'    => $payload,
        ]);
    }
}
