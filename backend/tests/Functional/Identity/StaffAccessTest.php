<?php

declare(strict_types=1);

namespace App\Tests\Functional\Identity;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Identity\Application\AcceptInvitation;
use App\Core\Identity\Application\Area\LinkRecord;
use App\Core\Identity\Application\ConfirmEmailChange;
use App\Core\Identity\Application\Invitations;
use App\Core\Identity\Application\LinkTokens;
use App\Core\Identity\Application\PasswordResetRequests;
use App\Core\Identity\Application\SaveAccessChange;
use App\Core\Identity\Application\StaffAccess;
use App\Core\Identity\Application\StaffReactivationMailGuard;
use App\Core\Identity\Application\Users;
use App\Core\Identity\Domain\Invitation;
use App\Core\Identity\Domain\LinkPurpose;
use App\Core\Identity\Domain\PasswordResetRequest;
use App\Core\Identity\Domain\Profile;
use App\Core\Identity\Domain\User;
use App\Core\Mail\Application\SendMailIntent;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Mail\Infrastructure\Messenger\SendMailIntentHandler;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\FieldSealer;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\Transaction;
use App\Core\Shared\Domain\EmailAddress;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\InvitedAccounts;
use App\Tests\Support\LeakedPasswordStub;
use App\Tests\Support\MailWorker;
use App\Tests\Support\RecordingTransport;
use App\Tests\Support\StaffAccounts;
use App\Tests\Support\SwitchableTransportFactory;
use Doctrine\ORM\EntityManagerInterface;
use Monolog\Handler\TestHandler;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\BrowserKit\Cookie;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Mailer\Transport\Smtp\SmtpTransport;
use Symfony\Component\Uid\Uuid;
use Symfony\Contracts\HttpClient\ResponseInterface;

/**
 * Profile change and deactivation by the admins (R-32-30, R-32-31 step 9, R-32-34 to R-32-36, R-32-38): both end every
 * session and every open link of the account; the last `active` admin always stays; staff without the action get 403
 * without data.
 */
#[Group('critical')]
final class StaffAccessTest extends ApiTestCase
{
    use InvitedAccounts;
    use StaffAccounts;

    private const string ORIGIN = 'http://localhost';

    private const string NEW_PASSWORD = 'a fresh and long passphrase';

    private const string FORBIDDEN = '{"type":"about:blank","title":"Forbidden","status":403,"detail":"Access to this resource is not allowed."}';

    private const string GONE = '{"type":"about:blank","title":"Gone","status":410,"detail":"This link is invalid or has expired.","code":"link_invalid"}';

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    #[\Override]
    protected function setUp(): void
    {
        LeakedPasswordStub::reset();
    }

    #[\Override]
    protected function tearDown(): void
    {
        LeakedPasswordStub::reset();
        parent::tearDown();
    }

    /** @return iterable<string, array{bool, bool, ?string}> */
    public static function reactivationNotices(): iterable
    {
        yield 'unchanged' => [false, false, null];

        yield 'deactivated again' => [true, false, 'account_inactive'];

        yield 'reactivated again without notice' => [true, true, 'account_changed'];
    }

    #[DataProvider('reactivationNotices')]
    public function testReactivationMailGuardRequiresTheSameActiveSecurityVersion(bool $deactivate, bool $reopen, ?string $reason): void
    {
        $client = $this->https();
        $this->asAdmin($client);
        $id = self::staff('anna@example.org', profiles: [Profile::Contact]);
        $path = '/api/admin/users/' . $id;
        self::assertSame(200, $this->post($client, $path . '/deactivate')->getStatusCode());
        $response = $client->request('POST', $path . '/reactivate', ['headers' => ['Origin' => self::ORIGIN], 'json' => ['notify' => true]]);
        self::assertSame(200, $response->getStatusCode());
        $reactivated = self::getContainer()->get(Users::class)->byId($id);
        self::assertInstanceOf(User::class, $reactivated);
        $recordId = StaffReactivationMailGuard::recordId($reactivated);

        if ($deactivate) {
            self::assertSame(200, $this->post($client, $path . '/deactivate')->getStatusCode());
        }

        if ($reopen) {
            self::assertSame(200, $this->post($client, $path . '/reactivate')->getStatusCode());
        }

        $em = self::getContainer()->get(EntityManagerInterface::class);
        $em->clear();
        $intents = $em->getRepository(MailIntent::class)->findBy(['occasion' => 'account-reactivated']);
        self::assertCount(1, $intents);
        self::assertSame($recordId, $intents[0]->recordId);
        $message = new SendMailIntent($intents[0]->id);
        $transport = new RecordingTransport();
        self::getContainer()->get(SwitchableTransportFactory::class)->use($transport);
        self::getContainer()->get(SendMailIntentHandler::class)($message);
        self::assertCount(null === $reason ? 1 : 0, $transport->accepted);
        $intent = MailWorker::intent(self::getContainer(), $message);
        self::assertSame([null === $reason ? 'accepted' : 'cancelled', $reason], [$intent->status()->value, $intent->failureReason()]);
    }

    public function testMailGuardCancelsWhenDeactivationWinsDuringSmtpStartup(): void
    {
        [, $id, $message] = $this->queuedReactivation();
        $smtp = $this->createMock(SmtpTransport::class);
        $smtp->expects(self::once())->method('start')->willReturnCallback(static function () use ($id): void {
            // Normal deactivation is already locked out. Simulate a change outside the lock protocol.
            self::db()->update('app_user', ['status' => 'deactivated'], ['id' => $id]);
        });
        $smtp->expects(self::never())->method('send');
        MailWorker::handler(self::getContainer(), $smtp)($message);

        $intent = MailWorker::intent(self::getContainer(), $message);
        self::assertSame(['cancelled', 'account_inactive'], [$intent->status()->value, $intent->failureReason()]);
    }

    public function testBusyStaffDeliveryReleasesTheAccountLockWithoutChargingMail(): void
    {
        [, $id, $message] = $this->queuedReactivation();
        $container = self::getContainer();
        $delivery = $container->get(SaveAccessChange::class)->deliveryLock($id);
        $transition = $container->get(LockFactory::class)->createLock(AcceptInvitation::lockKey($id));
        $transport = new RecordingTransport();
        $handler = MailWorker::handler($container, $transport);
        self::assertTrue($delivery->acquire());

        try {
            $handler($message);
            $intent = MailWorker::intent($container, $message);
            self::assertSame(['queued', 0, false], [$intent->status()->value, $intent->attempts(), $intent->isBudgeted()]);
            self::assertCount(0, $transport->accepted);
            self::assertTrue($transition->acquire());
            $transition->release();
        } finally {
            $delivery->release();
        }
        $handler($message);
        self::assertCount(1, $transport->accepted);
    }

    public function testMailGuardExcludesAccountChangesUntilTransportReturns(): void
    {
        [, $id, $message] = $this->queuedReactivation();
        $transition = self::getContainer()->get(LockFactory::class)->createLock(AcceptInvitation::lockKey($id));
        $delivery = self::getContainer()->get(SaveAccessChange::class)->deliveryLock($id);
        $transport = new RecordingTransport(onSend: static function () use ($transition, $delivery): void {
            self::assertFalse($delivery->acquireRead());
            self::assertFalse($transition->acquire());
        });
        MailWorker::handler(self::getContainer(), $transport)($message);
        self::assertCount(1, $transport->accepted);
        self::assertTrue($transition->acquire());
        $transition->release();
        self::assertTrue($delivery->acquireRead());
        $delivery->release();
    }

    public function testMailGuardWaitsForOuterAccountCommit(): void
    {
        [$actor, $id] = $this->queuedReactivation();
        $delivery = self::getContainer()->get(SaveAccessChange::class)->deliveryLock($id);
        self::getContainer()->get(Transaction::class)->runWriting(static function () use ($actor, $id, $delivery): void {
            self::getContainer()->get(StaffAccess::class)->deactivate($actor, $id);
            self::assertFalse($delivery->acquire());
        });
        self::assertTrue($delivery->acquire());
        $delivery->release();
    }

    public function testMailGuardStillExcludesDeactivationAfterAccountLeaseLoss(): void
    {
        [$actor, $id, $message] = $this->queuedReactivation();
        $intent = MailWorker::intent(self::getContainer(), $message);
        [$lease, $delivery] = self::getContainer()->get(StaffReactivationMailGuard::class)->deliveryLocks($intent->occasion, $intent->recordId);
        self::assertTrue($lease->acquire());
        self::assertTrue($delivery->acquire());
        // Model the database store admitting another owner while the transport is still sending.
        $lease->release();

        try {
            self::getContainer()->get(StaffAccess::class)->deactivate($actor, $id);
            self::fail('A security change committed during delivery.');
        } catch (Rejected $error) {
            self::assertSame(Rejection::StorageBusy, $error->reason);
        } finally {
            $delivery->release();
        }
        self::assertSame('active', self::db()->fetchOne('SELECT status FROM app_user WHERE id = ?', [$id]));
    }

    public function testMailGuardCancelsAfterConfirmedAddressChange(): void
    {
        [, $id, $message] = $this->queuedReactivation();
        $container = self::getContainer();
        $user = $container->get(Users::class)->byId($id);
        self::assertInstanceOf(User::class, $user);
        $version = $user->securityVersion();
        $now = $container->get(Clock::class)->now();
        $token = $container->get(LinkTokens::class)->issue(LinkPurpose::EmailChange, $now);
        $address = EmailAddress::fromString('changed-staff@example.org');
        $container->get(Invitations::class)->add(Invitation::emailChange(
            Uuid::v7()->toRfc4122(),
            $user,
            $address,
            $token->hash,
            $token->expiresAt,
            $now,
            'admin',
        ));
        $container->get(EntityManagerInterface::class)->flush();
        $container->get(ConfirmEmailChange::class)('client', $token->raw, 'admin');
        $changed = $container->get(Users::class)->byId($id);
        self::assertInstanceOf(User::class, $changed);
        self::assertSame([$address->value, $version + 1], [$changed->email()->value, $changed->securityVersion()]);
        $transport = new RecordingTransport();
        MailWorker::handler($container, $transport)($message);
        self::assertCount(0, $transport->accepted);
        self::assertSame('account_changed', MailWorker::intent($container, $message)->failureReason());
    }

    public function testStaffMailGuardLeavesCustomerRecordsAloneAndCancelsUnverifiableOldNotices(): void
    {
        self::bootKernel();
        $guard = self::getContainer()->get(StaffReactivationMailGuard::class);
        $id = Uuid::v7()->toRfc4122();
        $legacy = Uuid::v5(Uuid::fromString($id), 'account-reactivated-3')->toRfc4122();

        self::assertNull($guard->refusal('account-reactivated', new LinkRecord($id, 3)->mailRecordId()));
        self::assertSame('account_inactive', $guard->refusal('account-reactivated', Uuid::fromString($id)->toBase32() . '_3'));
        self::assertSame('account_changed', $guard->refusal('account-reactivated', $legacy));
        self::assertNull($guard->refusal('staff-access-granted', $legacy));
    }

    /** @return iterable<string, array{string}> */
    public static function patchTypes(): iterable
    {
        yield 'merge patch' => ['application/merge-patch+json'];

        yield 'json' => ['application/json'];
    }

    #[DataProvider('patchTypes')]
    public function testAProfileChangeEndsTheSessionsOfTheAccount(string $type): void
    {
        $client = $this->https();
        $anna = self::staff('anna@example.org', profiles: [Profile::Contact]);
        // The admin first: a test sign-in reuses the process's current session id, a password sign-in rotates it.
        $admin = $this->asAdmin($client);
        $session = $this->signInWithPassword($client, 'anna@example.org');

        $response = $this->profiles($client, $anna, ['profiles' => ['ROLE_EDITORIAL']], $type);

        self::assertSame(200, $response->getStatusCode());
        self::assertSame(['active', ['ROLE_EDITORIAL'], null], [$response->toArray()['status'], $response->toArray()['profiles'], $response->toArray()['invitation']]);
        self::assertSame(['["ROLE_EDITORIAL"]', 2], [$this->account($anna)['profiles'], (int) $this->account($anna)['security_version']]);
        self::assertSame(401, $this->meWith($client, $session), 'The session of the account ends at its next request.');
        self::assertNotSame($admin, $anna);
    }

    public function testTheSameProfilesChangeNothing(): void
    {
        $client = $this->https();
        $anna = self::staff('anna@example.org', profiles: [Profile::Contact]);
        $this->asAdmin($client);

        self::assertSame(200, $this->profiles($client, $anna, ['profiles' => ['ROLE_CONTACT']])->getStatusCode());
        self::assertSame(1, (int) $this->account($anna)['security_version']);
    }

    /** @return iterable<string, array{mixed, string, list<array<string, string>>}> */
    public static function refusedProfiles(): iterable
    {
        yield 'extra member' => [['profiles' => ['ROLE_EDITORIAL'], 'status' => 'active'], 'invalid_request', []];

        yield 'no profiles' => [['profiles' => []], 'validation', [['field' => 'profiles', 'code' => 'required']]];

        yield 'empty profile object' => [['profiles' => new \stdClass()], 'validation', [['field' => 'profiles', 'code' => 'required']]];

        yield 'numeric profile object' => [['profiles' => (object) ['ROLE_ADMIN']], 'validation', [['field' => 'profiles', 'code' => 'invalid']]];

        yield 'object among profiles' => [['profiles' => ['ROLE_ADMIN', new \stdClass()]], 'validation', [['field' => 'profiles', 'code' => 'invalid']]];

        yield 'missing profiles' => [new \stdClass(), 'validation', [['field' => 'profiles', 'code' => 'required']]];

        yield 'unknown profile' => [['profiles' => ['ROLE_SUPER']], 'validation', [['field' => 'profiles', 'code' => 'invalid']]];

        yield 'not a list' => [['profiles' => 'ROLE_ADMIN'], 'validation', [['field' => 'profiles', 'code' => 'invalid']]];
    }

    /** @param list<array<string, string>> $violations */
    #[DataProvider('refusedProfiles')]
    public function testRefusedBodiesChangeNothing(mixed $body, string $code, array $violations): void
    {
        $client = $this->https();
        $anna = self::staff('anna@example.org', profiles: [Profile::Contact]);
        $this->asAdmin($client);
        $before = $this->account($anna);

        $response = $this->profiles($client, $anna, $body);

        self::assertSame(422, $response->getStatusCode());
        $problem = json_decode($response->getContent(false), true);
        self::assertSame([$code, $violations], [$problem['code'] ?? null, $problem['violations'] ?? []]);
        self::assertSame($before, $this->account($anna));
    }

    public function testAProfileChangeInvalidatesThePendingInvitationAndARenewedLinkCarriesTheNewProfiles(): void
    {
        $client = $this->https();
        [$id, $old] = self::invite('new@example.org');
        $this->asAdmin($client);

        $changed = $this->profiles($client, $id, ['profiles' => ['ROLE_CONTACT']]);

        self::assertSame(200, $changed->getStatusCode());
        self::assertSame('invalidated', $changed->toArray()['invitation']['state']);
        self::assertSame('invalidated', $this->listed($client, $id)['invitation']['state']);
        self::assertSame(self::GONE, $this->accept($client, $old)->getContent(false), 'The old link is rejected.');
        self::assertSame('open', $this->post($client, '/api/admin/users/' . $id . '/invite')->toArray()['invitation']['state']);
        $new = $this->newestInvitationToken();
        self::assertSame(204, $this->accept($client, $new)->getStatusCode());
        self::assertSame(['active', '["ROLE_CONTACT"]'], [$this->account($id)['status'], $this->account($id)['profiles']]);
    }

    public function testNonAdjacentDeactivationsUseRowPermissionsAndPreserveTheSentinel(): void
    {
        $client = $this->https();
        $first = self::staff('bulk-first@example.org', profiles: [Profile::Contact]);
        $sentinel = self::staff('bulk-sentinel@example.org', profiles: [Profile::Editorial]);
        $last = self::staff('bulk-last@example.org', profiles: [Profile::Editorial]);
        self::signInAs($client, $sentinel);
        $before = [$this->account($first), $this->account($sentinel), $this->account($last)];

        foreach ([$first, $last] as $selected) {
            self::assertSame(403, $this->post($client, '/api/admin/users/' . $selected . '/deactivate')->getStatusCode());
            self::assertSame($before, [$this->account($first), $this->account($sentinel), $this->account($last)]);
        }
        $this->asAdmin($client);

        foreach ([$first, $last] as $selected) {
            self::assertSame(200, $this->post($client, '/api/admin/users/' . $selected . '/deactivate')->getStatusCode());
            self::assertSame('deactivated', $this->account($selected)['status']);
            self::assertSame(2, (int) $this->account($selected)['security_version']);
        }
        self::assertSame($before[1], $this->account($sentinel));
    }

    public function testADeactivationEndsBothSessionsLinksAndSignIn(): void
    {
        $client = $this->https();
        $anna = self::staff('anna@example.org', profiles: [Profile::Editorial]);
        $this->asAdmin($client);
        $first = $this->signInWithPassword($client, 'anna@example.org');
        $second = $this->signInWithPassword($client, 'anna@example.org');
        self::assertNotSame($first, $second);
        $reset = $this->resetLink($anna);

        $response = $this->post($client, '/api/admin/users/' . $anna . '/deactivate');

        self::assertSame(200, $response->getStatusCode());
        self::assertSame(['deactivated', null], [$response->toArray()['status'], $response->toArray()['invitation']]);
        self::assertSame(2, (int) $this->account($anna)['security_version']);
        self::assertSame(401, $this->meWith($client, $first));
        self::assertSame(401, $this->meWith($client, $second));
        $client->getKernelBrowser()->getCookieJar()->clear();
        $login = $client->request('POST', '/api/login', ['headers' => ['Origin' => self::ORIGIN], 'json' => self::credentials('anna@example.org')]);
        self::assertSame('{"type":"about:blank","title":"Unauthorized","status":401,"detail":"The sign-in was refused.","code":"invalid_credentials"}', $login->getContent(false), 'As for an unknown account.');
        $now = self::now();
        $resetResponse = $client->request('POST', '/api/password/reset', ['headers' => ['Origin' => self::ORIGIN, 'REMOTE_ADDR' => '198.51.100.11'], 'json' => ['token' => $reset, 'password' => self::NEW_PASSWORD, 'hp' => ''] + self::forge($now, $now, 'reset')]);
        self::assertSame(self::GONE, $resetResponse->getContent(false), 'The reset link is dead.');

        $this->asAdmin($client);
        self::assertSame(200, $this->post($client, '/api/admin/users/' . $anna . '/deactivate')->getStatusCode(), 'A repeat changes nothing.');
        self::assertSame(2, (int) $this->account($anna)['security_version']);
        self::assertSame(422, $this->profiles($client, $anna, ['profiles' => ['ROLE_ADMIN']])->getStatusCode(), 'A deactivated account keeps its profiles.');
    }

    public function testADeactivationRevokesThePendingInvitation(): void
    {
        $client = $this->https();
        [$id, $token] = self::invite('new@example.org');
        $this->asAdmin($client);

        self::assertSame(['deactivated', null], [$this->post($client, '/api/admin/users/' . $id . '/deactivate')->toArray()['status'], $this->listed($client, $id)['invitation']]);
        self::assertNotNull(self::db()->fetchOne('SELECT revoked_at FROM invitation WHERE user_id = ?', [$id]));
        self::assertSame(self::GONE, $this->accept($client, $token)->getContent(false));
    }

    public function testTheOnlyActiveAdminCannotDemoteOrDeactivateThemselvesAndAPendingAdminDoesNotCount(): void
    {
        $client = $this->https();
        self::invite('pending-admin@example.org', [Profile::Admin]);
        $admin = $this->asAdmin($client);
        $before = $this->account($admin);

        self::assertSame('own_account', $this->profiles($client, $admin, ['profiles' => ['ROLE_EDITORIAL']])->toArray(false)['code']);
        self::assertSame('own_account', $this->post($client, '/api/admin/users/' . $admin . '/deactivate')->toArray(false)['code']);
        self::assertSame($before, $this->account($admin));

        $second = self::staff('second@example.org');
        self::assertSame(200, $this->profiles($client, $second, ['profiles' => ['ROLE_EDITORIAL']])->getStatusCode(), 'Another active admin may be demoted.');
        self::assertSame(409, $this->post($client, '/api/admin/users/' . $admin . '/deactivate')->getStatusCode());
        $third = self::staff('third@example.org');
        self::assertSame('own_account', $this->post($client, '/api/admin/users/' . $admin . '/deactivate')->toArray(false)['code'], 'Another administrator never permits self-lockout.');
        self::assertSame('own_account', $this->profiles($client, $admin, ['profiles' => ['ROLE_CONTACT']])->toArray(false)['code']);
        self::assertSame($before, $this->account($admin));
        self::assertSame(['active', '["ROLE_ADMIN"]'], [$this->account($third)['status'], $this->account($third)['profiles']]);
    }

    public function testADeletionRemovesTheAccountItsLinksAndEndsItsSessionsAndKeepsLegalAuthors(): void
    {
        $client = $this->https();
        $anna = self::staff('anna@example.org', profiles: [Profile::Editorial]);
        $other = self::staff('other@example.org', profiles: [Profile::Editorial]);
        $admin = $this->asAdmin($client);
        $session = $this->signInWithPassword($client, 'anna@example.org');
        $this->resetLink($anna);
        $this->resetLink($other);
        [$pending] = self::invite('pending@example.org');
        self::db()->insert('legal_revision', ['id' => Uuid::v7()->toRfc4122(), 'kind' => 'imprint', 'locale' => 'en', 'version' => 1, 'state' => 'draft', 'title' => 'T', 'body' => 'B', 'author_id' => $anna, 'lock_version' => 1, 'created_at' => '2031-03-04 09:00:00']);

        self::assertSame(200, $this->post($client, '/api/admin/users/' . $anna . '/trash')->getStatusCode());
        $response = $this->remove($client, $anna);

        self::assertSame(204, $response->getStatusCode());
        self::assertFalse(self::db()->fetchOne('SELECT id FROM app_user WHERE id = ?', [$anna]), 'The account row is gone.');
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM password_reset_request WHERE user_id = ?', [$anna]));
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM password_reset_request WHERE user_id = ?', [$other]), 'Other accounts keep their requests.');
        self::assertSame($anna, self::db()->fetchOne("SELECT author_id FROM legal_revision WHERE kind = 'imprint'"), 'The revision keeps the author id.');
        self::assertSame(401, $this->meWith($client, $session), 'The session of the deleted account ends at its next request.');
        $client->getKernelBrowser()->getCookieJar()->clear();
        $login = $client->request('POST', '/api/login', ['headers' => ['Origin' => self::ORIGIN], 'json' => self::credentials('anna@example.org')]);
        self::assertSame(401, $login->getStatusCode());

        $this->asAdmin($client);
        self::assertSame(404, $this->remove($client, $anna)->getStatusCode(), 'A repeat finds no account.');
        self::assertSame(200, $this->post($client, '/api/admin/users/' . $pending . '/trash')->getStatusCode());
        self::assertSame(204, $this->remove($client, $pending)->getStatusCode(), 'A pending account goes with its invitation.');
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM invitation WHERE user_id = ?', [$pending]));
        self::assertNotFalse(self::db()->fetchOne('SELECT id FROM app_user WHERE id = ?', [$admin]));
    }

    public function testNoOneDeletesTheirOwnAccountEvenWithAnotherAdmin(): void
    {
        $client = $this->https();
        self::staff('second@example.org');
        $admin = $this->asAdmin($client);
        $before = $this->account($admin);

        foreach (['trash', 'deactivate', 'reactivate'] as $action) {
            self::assertSame('own_account', $this->post($client, '/api/admin/users/' . $admin . '/' . $action)->toArray(false)['code']);
        }
        self::assertSame('own_account', $this->profiles($client, $admin, ['profiles' => ['ROLE_EDITORIAL']])->toArray(false)['code']);

        self::assertSame('{"type":"about:blank","title":"Conflict","status":409,"detail":"The resource is not in a state that allows this request.","code":"own_account"}', $this->remove($client, $admin)->getContent(false));
        self::assertSame($before, $this->account($admin));
    }

    /** Over HTTP the actor is itself an active admin, so only a race reaches `last_admin`; the service refuses it for any actor. */
    public function testTheLastActiveAdminCannotBeDeletedAndAPendingAdminDoesNotCount(): void
    {
        $this->https();
        $only = self::staff('only@example.org', profiles: [Profile::Admin]);
        self::invite('pending-admin@example.org', [Profile::Admin]);
        $staff = self::staff('editor@example.org', profiles: [Profile::Editorial]);
        $access = self::getContainer()->get(StaffAccess::class);
        $before = $this->account($only);

        foreach ([$access->deactivate(...), $access->trash(...), $access->delete(...), static fn (string $actor, string $target) => $access->changeProfiles($actor, $target, ['profiles' => ['ROLE_EDITORIAL']])] as $remove) {
            try {
                $remove($staff, $only);
                self::fail('The last active admin was removed.');
            } catch (Rejected $refusal) {
                self::assertSame(Rejection::LastAdmin, $refusal->reason);
            }
        }
        self::assertSame($before, $this->account($only));

        self::staff('second@example.org', profiles: [Profile::Admin]);
        $access->trash($staff, $only);
        $access->delete($staff, $only);
        self::assertFalse(self::db()->fetchOne('SELECT id FROM app_user WHERE id = ?', [$only]), 'With another active admin the deletion goes through.');
    }

    public function testAnUnknownAccountIs404(): void
    {
        $client = $this->https();
        $this->asAdmin($client);
        $unknown = '01890000-0000-7000-8000-000000000404';

        self::assertSame(404, $this->profiles($client, $unknown, ['profiles' => ['ROLE_EDITORIAL']])->getStatusCode());
        self::assertSame(404, $this->post($client, '/api/admin/users/' . $unknown . '/deactivate')->getStatusCode());
        self::assertSame(404, $this->remove($client, $unknown)->getStatusCode());
    }

    /** @return iterable<string, array{Profile}> */
    public static function staffWithoutTheActions(): iterable
    {
        yield 'editorial' => [Profile::Editorial];

        yield 'contact' => [Profile::Contact];
    }

    #[DataProvider('staffWithoutTheActions')]
    public function testStaffWithoutTheActionsGet403WithoutData(Profile $profile): void
    {
        $client = $this->https();
        $target = self::staff('target@example.org', profiles: [Profile::Editorial]);
        self::signInAs($client, self::staff('staff@example.org', profiles: [$profile]));
        $before = $this->account($target);

        self::assertSame(self::FORBIDDEN, $this->profiles($client, $target, ['profiles' => ['ROLE_ADMIN']])->getContent(false));
        self::assertSame(self::FORBIDDEN, $this->post($client, '/api/admin/users/' . $target . '/deactivate')->getContent(false));
        self::assertSame(self::FORBIDDEN, $this->post($client, '/api/admin/users/' . $target . '/trash')->getContent(false));
        self::assertSame(self::FORBIDDEN, $this->post($client, '/api/admin/users/' . $target . '/restore')->getContent(false));
        self::assertSame(self::FORBIDDEN, $this->post($client, '/api/admin/users/' . $target . '/reactivate')->getContent(false));
        self::assertSame(self::FORBIDDEN, $this->remove($client, $target)->getContent(false));
        self::assertSame($before, $this->account($target));
    }

    public function testSecurityEventsNameActorAndTarget(): void
    {
        $client = $this->https();
        $anna = self::staff('anna@example.org', profiles: [Profile::Contact]);
        $admin = $this->asAdmin($client);
        $events = [];
        $collect = static function () use (&$events): void {
            $handler = self::getContainer()->get('monolog.handler.main');
            self::assertInstanceOf(TestHandler::class, $handler);

            foreach ($handler->getRecords() as $record) {
                if (\in_array($record->context['event'] ?? null, ['profiles_changed', 'user_deactivated', 'user_deleted'], true)) {
                    // No address, no name: ids and the reason only.
                    self::assertSame([], array_diff(array_keys($record->context), ['event', 'result', 'reason', 'actorId', 'userId']));
                    $events[] = [$record->channel, $record->context['event'], $record->context['result'], $record->context['actorId'], $record->context['userId'], $record->context['reason'] ?? null];
                }
            }
            $handler->clear();
        };

        $this->profiles($client, $anna, ['profiles' => ['ROLE_EDITORIAL']]);
        $collect();
        $this->post($client, '/api/admin/users/' . $anna . '/deactivate');
        $collect();
        $this->post($client, '/api/admin/users/' . $admin . '/deactivate');
        $collect();
        $this->remove($client, $admin);
        $collect();
        $this->post($client, '/api/admin/users/' . $anna . '/trash');
        $this->remove($client, $anna);
        $collect();

        self::assertSame([
            ['security', 'profiles_changed', 'success', $admin, $anna, null],
            ['security', 'user_deactivated', 'success', $admin, $anna, null],
            ['security', 'user_deactivated', 'failure', $admin, $admin, 'own_account'],
            ['security', 'user_deleted', 'failure', $admin, $admin, 'own_account'],
            ['security', 'user_deleted', 'success', $admin, $anna, null],
        ], $events);
    }

    public function testTrashOperationsRequireASessionAndChangeNothingForAVisitor(): void
    {
        $client = $this->https();
        $id = self::staff('visitor-protected@example.org', profiles: [Profile::Contact]);
        $before = $this->account($id);

        foreach (['trash', 'restore', 'reactivate'] as $action) {
            self::assertSame(401, $this->post($client, '/api/admin/users/' . $id . '/' . $action)->getStatusCode());
        }
        self::assertSame(401, $this->remove($client, $id)->getStatusCode());
        self::assertSame($before, $this->account($id));
    }

    /** @return iterable<string, array{string}> */
    public static function restorableStates(): iterable
    {
        foreach (['pending', 'active', 'deactivated'] as $state) {
            yield $state => [$state];
        }
    }

    #[DataProvider('restorableStates')]
    public function testTrashRestoresThePriorStateAndRoleWithoutMailAndReservesTheAddress(string $state): void
    {
        $client = $this->https();
        $id = 'pending' === $state ? self::invite('trash@example.org', [Profile::Contact])[0] : self::staff('trash@example.org', profiles: [Profile::Contact]);
        $actor = $this->asAdmin($client);

        if ('deactivated' === $state) {
            self::assertSame(200, $this->post($client, '/api/admin/users/' . $id . '/deactivate')->getStatusCode());
        }
        $before = $this->account($id);
        $mails = self::db()->fetchOne('SELECT COUNT(*) FROM mail_intent');
        self::assertSame(409, $this->remove($client, $id)->getStatusCode(), 'Permanent deletion requires the trash.');
        $trashed = $this->post($client, '/api/admin/users/' . $id . '/trash')->toArray();
        self::assertSame(['trash', $state], [$trashed['status'], $trashed['restorationStatus']]);
        $this->assertTrashAudit('user_trashed', $actor, $id);
        self::assertSame(409, $this->post($client, '/api/admin/users/' . $id . '/trash')->getStatusCode());
        self::assertNotContains($id, array_column($client->request('GET', '/api/admin/users')->toArray()['items'], 'id'));
        self::assertContains($id, array_column($client->request('GET', '/api/admin/users?includeTrash=1')->toArray()['items'], 'id'));
        $conflict = $client->request('POST', '/api/admin/users/invitations', ['headers' => ['Origin' => self::ORIGIN], 'json' => ['email' => 'trash@example.org', 'profiles' => ['ROLE_CONTACT']]]);
        self::assertSame(409, $conflict->getStatusCode());
        self::assertSame([['field' => 'email', 'code' => 'trash']], $conflict->toArray(false)['violations']);
        $restored = $this->post($client, '/api/admin/users/' . $id . '/restore');
        self::assertSame(200, $restored->getStatusCode(), $restored->getContent(false));
        self::assertSame($state, $restored->toArray()['status']);
        $this->assertTrashAudit('user_restored', $actor, $id, $state);
        self::assertSame($before['profiles'], $this->account($id)['profiles']);
        self::assertSame($before['password_hash'], $this->account($id)['password_hash']);
        self::assertSame($mails, self::db()->fetchOne('SELECT COUNT(*) FROM mail_intent'), 'Restore sends nothing.');
        self::assertSame(409, $this->remove($client, $id)->getStatusCode());
        self::assertSame(200, $this->post($client, '/api/admin/users/' . $id . '/trash')->getStatusCode());
        self::assertSame(204, $this->remove($client, $id)->getStatusCode());
        $this->assertTrashAudit('user_deleted', $actor, $id);
        self::assertFalse(self::db()->fetchOne('SELECT id FROM app_user WHERE id = ?', [$id]));
    }

    /** @return iterable<string, array{string, string, bool}> */
    public static function reversibleAccessChanges(): iterable
    {
        yield 'trash and restore' => ['trash', 'restore', false];

        yield 'deactivate and reactivate' => ['deactivate', 'reactivate', false];

        yield 'legacy deactivated account' => ['deactivate', 'reactivate', true];
    }

    #[DataProvider('reversibleAccessChanges')]
    public function testReversibleChangesNeverReviveSessionsOrResetLinks(string $off, string $on, bool $legacy): void
    {
        $client = $this->https();
        $id = self::staff('compromised@example.org', profiles: [Profile::Contact]);
        $actor = $this->asAdmin($client);
        $first = $this->signInWithPassword($client, 'compromised@example.org');
        $second = $this->signInWithPassword($client, 'compromised@example.org');
        $reset = $this->resetLink($id);
        $before = $this->account($id);
        $mailsBefore = self::db()->fetchOne('SELECT COUNT(*) FROM mail_intent');
        self::assertSame(200, $this->post($client, '/api/admin/users/' . $id . '/' . $off)->getStatusCode());

        if ($legacy) {
            self::db()->executeStatement('UPDATE app_user SET deactivated_from = NULL WHERE id = ?', [$id]);
        }
        self::assertSame(410, $client->request('POST', '/api/password/check', ['headers' => ['Origin' => self::ORIGIN], 'json' => ['token' => $reset]])->getStatusCode());
        self::assertSame(401, $this->meWith($client, $first));
        self::assertSame(401, $this->meWith($client, $second));
        $client->getKernelBrowser()->getCookieJar()->clear();
        self::assertSame(401, $client->request('POST', '/api/login', ['headers' => ['Origin' => self::ORIGIN], 'json' => self::credentials('compromised@example.org')])->getStatusCode());
        $mails = self::db()->fetchOne('SELECT COUNT(*) FROM mail_intent');
        $now = self::now();
        self::assertSame(202, $client->request('POST', '/api/password/forgot', ['headers' => ['Origin' => self::ORIGIN], 'json' => ['email' => 'compromised@example.org', 'hp' => ''] + self::forge($now, $now, 'forgot')])->getStatusCode());
        self::assertSame($mails, self::db()->fetchOne('SELECT COUNT(*) FROM mail_intent'));
        $this->asAdmin($client);
        self::assertSame('active', $this->post($client, '/api/admin/users/' . $id . '/' . $on)->toArray()['status']);
        $this->assertTrashAudit('reactivate' === $on ? 'user_reactivated' : 'user_restored', $actor, $id, 'active');
        self::assertSame(410, $client->request('POST', '/api/password/check', ['headers' => ['Origin' => self::ORIGIN], 'json' => ['token' => $reset]])->getStatusCode());
        self::assertSame(401, $this->meWith($client, $first));
        self::assertSame(401, $this->meWith($client, $second));
        $client->getKernelBrowser()->getCookieJar()->clear();
        $client->getKernelBrowser()->getCookieJar()->set(new Cookie('REMEMBERME', $first, null, '/', 'localhost', true));
        self::assertSame(401, $client->request('GET', '/api/me')->getStatusCode(), 'No remember-me authenticator exists; a cookie cannot restore access.');
        self::assertSame(410, $client->request('POST', '/api/password/reset', ['headers' => ['Origin' => self::ORIGIN], 'json' => ['token' => $reset, 'password' => self::NEW_PASSWORD, 'hp' => ''] + self::forge($now, $now, 'reset')])->getStatusCode());
        $this->signInWithPassword($client, 'compromised@example.org');
        self::assertSame($before['profiles'], $this->account($id)['profiles']);
        self::assertSame($before['password_hash'], $this->account($id)['password_hash']);
        self::assertSame($mailsBefore, self::db()->fetchOne('SELECT COUNT(*) FROM mail_intent'));
    }

    public function testPendingTrashRestoreKeepsTheOldInvitationDead(): void
    {
        $client = $this->https();
        [$id, $token] = self::invite('pending-trash@example.org');
        $this->asAdmin($client);
        self::assertSame(200, $this->post($client, '/api/admin/users/' . $id . '/trash')->getStatusCode());
        self::assertSame(410, $client->request('POST', '/api/invitations/check', ['headers' => ['Origin' => self::ORIGIN], 'json' => ['token' => $token]])->getStatusCode());
        self::assertSame(self::GONE, $this->accept($client, $token)->getContent(false));
        self::assertSame(200, $this->post($client, '/api/admin/users/' . $id . '/restore')->getStatusCode());
        self::assertSame(410, $client->request('POST', '/api/invitations/check', ['headers' => ['Origin' => self::ORIGIN], 'json' => ['token' => $token]])->getStatusCode());
        self::assertSame(self::GONE, $this->accept($client, $token)->getContent(false));
        self::assertSame('revoked', $this->listed($client, $id)['invitation']['state']);
        self::assertSame('open', $this->post($client, '/api/admin/users/' . $id . '/invite')->toArray()['invitation']['state']);
    }

    public function testReactivationRequiresDeactivatedStateAndDoesNotReviveAnInvitation(): void
    {
        $client = $this->https();
        [$id, $token] = self::invite('reactivated-pending@example.org');
        $actor = $this->asAdmin($client);
        self::assertSame(409, $this->post($client, '/api/admin/users/' . $id . '/reactivate')->getStatusCode());
        self::assertSame(200, $this->post($client, '/api/admin/users/' . $id . '/deactivate')->getStatusCode());
        self::assertSame(200, $this->post($client, '/api/admin/users/' . $id . '/trash')->getStatusCode());
        $restored = $this->post($client, '/api/admin/users/' . $id . '/restore')->toArray();
        self::assertSame(['deactivated', 'pending'], [$restored['status'], $restored['reactivationStatus']]);
        self::assertSame('pending', $this->post($client, '/api/admin/users/' . $id . '/reactivate')->toArray()['status']);
        self::assertSame(self::GONE, $this->accept($client, $token)->getContent(false));
        self::assertSame('open', $this->post($client, '/api/admin/users/' . $id . '/invite')->toArray()['invitation']['state']);
        self::assertSame(200, $this->post($client, '/api/admin/users/' . $id . '/trash')->getStatusCode());
        self::assertSame(409, $this->post($client, '/api/admin/users/' . $id . '/reactivate')->getStatusCode());

        try {
            self::getContainer()->get(StaffAccess::class)->reactivate($actor, $actor);
            self::fail('An actor cannot reactivate their own account.');
        } catch (Rejected $refusal) {
            self::assertSame(Rejection::OwnAccount, $refusal->reason);
        }
    }

    /** @return array{string, string, SendMailIntent} */
    private function queuedReactivation(): array
    {
        self::bootKernel();
        $actor = self::staff('admin@example.org');
        self::getContainer()->get(SettingsSeeder::class)->seed();
        $id = self::staff('anna@example.org', profiles: [Profile::Contact]);
        $access = self::getContainer()->get(StaffAccess::class);
        $access->deactivate($actor, $id);
        $access->reactivate($actor, $id, true);
        $intent = self::getContainer()->get(EntityManagerInterface::class)->getRepository(MailIntent::class)->findOneBy(['occasion' => 'account-reactivated']);
        self::assertInstanceOf(MailIntent::class, $intent);

        return [$actor, $id, new SendMailIntent($intent->id)];
    }

    private function assertTrashAudit(string $event, string $actor, string $id, ?string $state = null): void
    {
        $handler = self::getContainer()->get('monolog.handler.main');
        self::assertInstanceOf(TestHandler::class, $handler);
        $records = array_values(array_filter($handler->getRecords(), static fn (\Monolog\LogRecord $record): bool => ($record->context['event'] ?? '') === $event && ($record->context['result'] ?? '') === 'success'));
        self::assertCount(1, $records);
        self::assertSame([$actor, $id, $state], [$records[0]->context['actorId'], $records[0]->context['userId'], $records[0]->context['status'] ?? null]);
    }

    private function https(): Client
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        self::getContainer()->get(SettingsSeeder::class)->seed();

        return $client;
    }

    /** Signs the client in as the (first) admin, created on first use; returns its id. */
    private function asAdmin(Client $client): string
    {
        $id = self::db()->fetchOne("SELECT id FROM app_user WHERE email = 'admin@example.org'");
        $id = \is_string($id) ? $id : self::staff('admin@example.org');
        self::signInAs($client, $id);

        return $id;
    }

    /** A real session from the sign-in endpoint; the cookies the client held before are restored afterwards. */
    private function signInWithPassword(Client $client, string $email): string
    {
        $jar = $client->getKernelBrowser()->getCookieJar();
        $saved = $jar->all();
        $jar->clear();
        $response = $client->request('POST', '/api/login', ['headers' => ['Origin' => self::ORIGIN], 'json' => self::credentials($email)]);
        self::assertSame(200, $response->getStatusCode());
        $cookie = $jar->get(LoginTest::COOKIE, '/', 'localhost');
        self::assertInstanceOf(Cookie::class, $cookie);
        $jar->clear();

        foreach ($saved as $kept) {
            $jar->set($kept);
        }

        return $cookie->getValue();
    }

    private function meWith(Client $client, string $session): int
    {
        $jar = $client->getKernelBrowser()->getCookieJar();
        $jar->clear();
        $jar->set(new Cookie(LoginTest::COOKIE, $session, null, '/', 'localhost', true));

        return $client->request('GET', '/api/me')->getStatusCode();
    }

    private function resetLink(string $userId): string
    {
        $container = self::getContainer();
        $user = $container->get(Users::class)->byId($userId);
        self::assertInstanceOf(User::class, $user);
        $now = $container->get(Clock::class)->now();
        $token = $container->get(LinkTokens::class)->issue(LinkPurpose::Reset, $now);
        $container->get(PasswordResetRequests::class)->add(PasswordResetRequest::issue(Uuid::v7()->toRfc4122(), $user, $token->hash, $token->expiresAt, $now));
        $em = $container->get(EntityManagerInterface::class);
        $em->flush();
        $em->clear();

        return $token->raw;
    }

    private function profiles(Client $client, string $id, mixed $body, string $type = 'application/merge-patch+json'): ResponseInterface
    {
        return $client->request('PATCH', '/api/admin/users/' . $id . '/profiles', ['headers' => ['Origin' => self::ORIGIN, 'Content-Type' => $type], 'body' => json_encode($body, \JSON_THROW_ON_ERROR)]);
    }

    private function remove(Client $client, string $id): ResponseInterface
    {
        return $client->request('DELETE', '/api/admin/users/' . $id, ['headers' => ['Origin' => self::ORIGIN, 'Content-Type' => 'application/json'], 'body' => '{}']);
    }

    private function post(Client $client, string $path): ResponseInterface
    {
        return $client->request('POST', $path, ['headers' => ['Origin' => self::ORIGIN], 'json' => new \stdClass()]);
    }

    /** @return array<string, mixed> the row of the account in the user list */
    private function listed(Client $client, string $id): array
    {
        foreach ($client->request('GET', '/api/admin/users')->toArray()['items'] as $item) {
            if ($id === $item['id']) {
                return $item;
            }
        }

        return self::fail('The account is not listed.');
    }

    private function accept(Client $client, string $token): ResponseInterface
    {
        $now = self::now();

        return $client->request('POST', '/api/invitations/accept', ['headers' => ['Origin' => self::ORIGIN, 'REMOTE_ADDR' => '198.51.100.10'], 'json' => ['token' => $token, 'password' => self::NEW_PASSWORD, 'hp' => ''] + self::forge($now, $now, 'invite')]);
    }

    private function newestInvitationToken(): string
    {
        $payload = json_decode((string) self::db()->fetchOne("SELECT payload FROM mail_intent WHERE occasion = 'invitation' ORDER BY record_id DESC"), true);
        $link = \is_array($payload) ? $payload['request']['fields']['link'] ?? null : null;
        $link = \is_string($link) ? self::getContainer()->get(FieldSealer::class)->open($link) : '';

        return 1 === preg_match('~\?token=([A-Za-z0-9_-]{43})$~', $link, $match) ? $match[1] : self::fail('No invitation mail carries a link.');
    }

    /** @return array<string, mixed> */
    private function account(string $id): array
    {
        $row = self::db()->fetchAssociative('SELECT status, password_hash, profiles, security_version FROM app_user WHERE id = ?', [$id]);
        self::assertIsArray($row);

        return $row;
    }
}
