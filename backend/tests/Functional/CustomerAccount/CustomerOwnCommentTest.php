<?php

declare(strict_types=1);

namespace App\Tests\Functional\CustomerAccount;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\CustomerAccount\Application\CustomerAccounts as Accounts;
use App\Core\CustomerAccount\Application\CustomerSignIn;
use App\Core\CustomerAccount\Application\SubmitCustomerComment;
use App\Core\Customers\Application\Person\CustomerId;
use App\Core\Identity\Application\AccountComments;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Shared\Application\AntiSpam\Submission;
use App\Core\Shared\Application\ModuleSettings;
use App\Core\Shared\Application\ModuleStates;
use App\Tests\Support\CommentApiFixture;
use App\Tests\Support\CustomerAccounts;
use App\Tests\Support\FiberLockStore;
use App\Tests\Support\PersonContentKernel;
use App\Tests\Support\SpyPasswordHasher;
use App\Tests\Support\StaffAccounts;
use Doctrine\DBAL\Types\Types;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;
use Symfony\Contracts\HttpClient\ResponseInterface;

/**
 * A comment of a customer of the person model (#2511; plan 31, 4.1, 6.1, R-31-70): it carries the customer id and the
 * name the customer sees of themselves, under the rules every comment has.
 */
#[Group('critical')]
#[Group('content-v4')]
final class CustomerOwnCommentTest extends ApiTestCase
{
    use CommentApiFixture {
        setUp as private setUpComments;
    }
    use CustomerAccounts;
    use StaffAccounts;

    private const string EMAIL = 'carla@example.org';

    /** @var array{customer: string, person: string, account: ?string} */
    private array $carla;

    #[\Override]
    protected function setUp(): void
    {
        $this->setUpComments();
        self::getContainer()->set(PasswordHasher::class, new SpyPasswordHasher());
        self::customerAreaOn();
        $this->carla = self::customerWith(self::EMAIL);
    }

    public function testTheSessionSaysWhoWrites(): void
    {
        $this->enter();
        $other = self::customerWith('other@example.org');
        $response = $this->submit(['name' => 'Forged name', 'email' => 'forged@example.org', 'customerId' => $other['customer'], 'personId' => $other['person'], 'accountId' => $other['person'], 'message' => 'Private comment canary']);
        self::assertSame(202, $response->getStatusCode());
        self::assertSame(['status' => 'accepted'], $response->toArray());
        self::assertStringContainsString('no-store', $response->getHeaders()['cache-control'][0]);
        self::assertSame(
            ['account_id' => $this->carla['person'], 'author_kind' => 'customer', 'author_name' => 'Carla Customer', 'author_email' => null, 'status' => 'pending'],
            $this->db->fetchAssociative('SELECT account_id, author_kind, author_name, author_email, status FROM post_comment'),
        );
        $public = $this->client->request('GET', $this->listUrl());
        self::assertSame([], $public->toArray()['items']);
        self::assertSame(['Private comment canary'], array_column($this->client->request('GET', '/api/customer/export')->toArray()['persons'][0]['comments'], 'text'));
        $this->db->executeStatement("UPDATE post_comment SET status = 'approved'");
        $public = $this->client->request('GET', $this->listUrl());
        self::assertSame(['Carla Customer', 'customer'], [$public->toArray()['items'][0]['name'], $public->toArray()['items'][0]['kind']]);
        self::assertStringNotContainsString($this->carla['person'], $public->getContent());
        self::assertStringNotContainsString($this->carla['customer'], $public->getContent());
    }

    /** R-31-70: a name that only staff typed must not appear on the website by way of a comment. */
    public function testAHiddenNameIsNeverPublished(): void
    {
        $this->enter();
        $this->db->update('customer_person', ['first_name' => 'Stafftyped', 'last_name' => 'Hidden', 'profile_source' => 'staff'], ['id' => $this->carla['person']]);
        $missing = $this->submit(['name' => '']);
        self::assertSame(422, $missing->getStatusCode());
        self::assertSame(['name'], array_column($missing->toArray(false)['violations'], 'field'));
        self::assertStringNotContainsString('Stafftyped', $missing->getContent(false));
        self::getContainer()->get(ModuleSettings::class)->save('comments', ['customersOnly' => true]);
        self::assertSame(403, $this->client->request('POST', '/api/comments/submissions', ['json' => $this->payload()])->getStatusCode(), 'Customers only.');
        self::assertSame(202, $this->submit(['name' => 'Nickname'])->getStatusCode());
        self::assertSame(['Nickname'], $this->db->fetchFirstColumn('SELECT author_name FROM post_comment'));
        self::assertNull($this->client->request('GET', '/api/customer/me')->toArray()['displayName'], 'The nickname stays with the comment.');
    }

    public function testRefusalsStoreNothing(): void
    {
        $this->enter();

        foreach ([['sig' => 'forged'], ['message' => 'x'], ['parent' => 42], self::forge(self::now() - 3, self::now() - 3, 'account-login')] as $changes) {
            self::assertSame(422, $this->submit($changes)->getStatusCode(), json_encode(array_keys($changes), \JSON_THROW_ON_ERROR));
        }
        self::assertSame([404, 404], [$this->submit(['post' => 'unknown'])->getStatusCode(), $this->submit(['locale' => 'fr'])->getStatusCode()]);
        self::assertSame(413, $this->submit(['message' => str_repeat('x', 66_000)])->getStatusCode());
        self::assertSame(400, $this->client->request('POST', '/api/customer/comments', ['headers' => ['Origin' => self::SITE, 'Content-Type' => 'application/json'], 'body' => '[1]'])->getStatusCode());

        foreach (['https://foreign.invalid', 'null', ''] as $origin) {
            self::assertSame(403, $this->client->request('POST', '/api/customer/comments', ['headers' => ['Origin' => $origin], 'json' => $this->payload()])->getStatusCode(), $origin);
        }
        $this->db->update('page', ['comments_open' => false], ['id' => $this->post], ['comments_open' => Types::BOOLEAN]);
        self::assertSame(403, $this->submit()->getStatusCode());
        $this->db->update('page', ['comments_open' => true], ['id' => $this->post], ['comments_open' => Types::BOOLEAN]);
        $states = self::getContainer()->get(ModuleStates::class);

        foreach (['customer_account', 'comments'] as $module) {
            $states->save($module, false);
            self::assertSame(404, $this->submit()->getStatusCode(), $module);
            $states->save($module, true);
        }
        self::assertSame(202, $this->submit(['hp' => 'filled'])->getStatusCode(), 'A filled honeypot gets the answer of everybody.');
        $this->client->getKernelBrowser()->getCookieJar()->clear();
        self::assertSame(401, $this->submit()->getStatusCode());
        self::signInAs($this->client, self::staff('staff@example.org'));
        self::assertSame(401, $this->submit()->getStatusCode(), 'A staff session is no customer.');
        self::assertSame(0, (int) $this->db->fetchOne('SELECT COUNT(*) FROM post_comment'));
        self::assertSame(202, $this->client->request('POST', '/api/comments/submissions', ['json' => $this->payload()])->getStatusCode(), 'The same payload is accepted from a visitor.');
    }

    public function testACommentWaitsForAClosingAndAttachesToNobody(): void
    {
        $this->enter();
        $container = self::getContainer();
        $key = CustomerSignIn::lockKey(new CustomerId($this->carla['customer']));
        $locks = new LockFactory(new FiberLockStore());
        $submit = new SubmitCustomerComment($container->get(Accounts::class), $container->get(AccountComments::class), $locks);
        $submission = Submission::fromPayload('comment', '192.0.2.1', $this->payload());
        $waiting = new \Fiber(function () use ($submit, $submission): string {
            try {
                $submit((string) $this->carla['account'], new CustomerId($this->carla['customer']), 1, $submission);

                return 'submitted';
            } catch (AccessDeniedException) {
                return 'account ended';
            }
        });

        // A session that names another customer than the person has now attaches nothing either (R-31-122).
        try {
            $submit((string) $this->carla['account'], new CustomerId(self::customerWith('other@example.org')['customer']), 1, $submission);
            self::fail('The comment was taken.');
        } catch (AccessDeniedException) {
            self::assertSame(0, (int) $this->db->fetchOne('SELECT COUNT(*) FROM post_comment'));
        }
        $closing = $locks->createLock($key);
        self::assertTrue($closing->acquire());
        self::assertSame('waiting', $waiting->start());
        $this->db->executeStatement("UPDATE customer SET status = 'trash', trashed_at = '2031-03-04 10:00:00' WHERE id = ?", [$this->carla['customer']]);
        $closing->release();
        $waiting->resume();
        self::assertSame('account ended', $waiting->getReturn());
        self::assertSame(0, (int) $this->db->fetchOne('SELECT COUNT(*) FROM post_comment'));
    }

    /** @param array<mixed> $options */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new PersonContentKernel('test', true);
    }

    /** @return list<string> */
    protected function enabledCommentModules(): array
    {
        return ['comments', 'customers', 'customer_account'];
    }

    /** The customer cookies are for HTTPS only. */
    private function enter(): void
    {
        $this->client->setDefaultOptions(['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        self::assertSame(200, self::customerSignIn($this->client, self::EMAIL)->getStatusCode());
    }

    /** @param array<string, mixed> $changes */
    private function submit(array $changes = []): ResponseInterface
    {
        return $this->client->request('POST', '/api/customer/comments', ['headers' => ['Origin' => self::SITE], 'json' => $this->payload($changes)]);
    }
}
