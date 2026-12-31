<?php

declare(strict_types=1);

namespace App\Tests\Functional\CustomerAccount;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\CustomerAccount\Application\ConfirmCustomerEmailChange;
use App\Core\Identity\Application\Area\AreaLinks;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Identity\Domain\LinkPurpose;
use App\Core\Identity\Domain\Profile;
use App\Core\Identity\Infrastructure\Persistence\DbalAreaLinks;
use App\Core\Identity\Infrastructure\Persistence\DbalAreaResets;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\CustomerAccountPages;
use App\Core\Shared\Application\QueueBacklog;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\CustomerAccounts;
use App\Tests\Support\CustomerLinks;
use App\Tests\Support\CustomerRegistrations;
use App\Tests\Support\InterferingAreaLinks;
use App\Tests\Support\InterferingLockStore;
use App\Tests\Support\MutableClock;
use App\Tests\Support\PersonKernel;
use App\Tests\Support\RecordingTransport;
use App\Tests\Support\SpyPasswordHasher;
use App\Tests\Support\StaffAccounts;
use App\Tests\Support\SwitchableTransportFactory;
use Doctrine\DBAL\ParameterType;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\TestWith;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Uid\Uuid;
use Symfony\Contracts\HttpClient\ResponseInterface;

/**
 * Staff shut and open the account of a customer (#2513; plan 31, 6.3 and 8.2; R-31-57, R-31-58, R-31-103, the staff half
 * of AK-31-30): what ends, that nothing of it comes back, and what a refused or failed step leaves.
 */
#[Group('critical')]
final class CustomerAccessTest extends ApiTestCase
{
    use CustomerAccounts;
    use CustomerLinks;
    use CustomerRegistrations;
    use StaffAccounts;

    private const string ADDRESS = 'carla@example.org';

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    private Client $staff;

    private InterferingAreaLinks $links;

    /** What happens once, when the next change takes the fence of the mail queue: it has read what it acts on by then. */
    private ?\Closure $competitor = null;

    private MutableClock $clock;

    #[\Override]
    protected function setUp(): void
    {
        $this->staff = self::createClient([], ['headers' => ['Accept' => 'application/json']]);
        $this->staff->disableReboot();
        $this->links = new InterferingAreaLinks(new DbalAreaLinks(self::db(), new DbalAreaResets(self::db(), 'account', 'customer_account'), 'account', 'customer_account'));
        $this->clock = new MutableClock();
        self::getContainer()->set('app.limiter_lock_factory', new LockFactory(new InterferingLockStore(QueueBacklog::ADMISSION_LOCK, function (): void {
            [$once, $this->competitor] = [$this->competitor, null];
            $once?->__invoke();
        })));
        self::getContainer()->set(Clock::class, $this->clock);
        self::getContainer()->set(PasswordHasher::class, new SpyPasswordHasher());
        self::getContainer()->set(AreaLinks::class, $this->links);
        self::getContainer()->get(SettingsSeeder::class)->seed();
        self::getContainer()->set(CustomerAccountPages::class, new CustomerAccountPages(true));
        self::customerAreaOn();
        self::registrationMode('invitation');
        self::signInAs($this->staff, self::staff('operator@example.org'));
    }

    /** @return iterable<string, array{'active'|'invited', string, string, string}> state, what ends it, what brings it back, the state between */
    public static function endings(): iterable
    {
        yield 'an active account is deactivated' => ['active', 'deactivate', 'reactivate', 'deactivated'];

        yield 'an invited account is deactivated' => ['invited', 'deactivate', 'reactivate', 'deactivated'];

        yield 'staff move a customer with an active account to the trash' => ['active', 'trash', 'restore', 'active'];

        yield 'staff move an invited customer to the trash' => ['invited', 'trash', 'restore', 'invited'];
    }

    /**
     * AK-31-30, R-31-57, R-31-58, R-31-103: sessions, "stay signed in" and every kind of link end, and are still dead after
     * the way back, which returns the state and nothing else.
     *
     * @param 'active'|'invited' $state
     */
    #[DataProvider('endings')]
    public function testDeactivationAndTrashEndEverythingAndNothingComesBack(string $state, string $end, string $back, string $between): void
    {
        $ids = self::customerWith(self::ADDRESS, $state);
        $account = (string) $ids['account'];
        $other = (string) self::customerWith('other@example.org')['account'];
        $links = ['invite' => self::linkOf($account, LinkPurpose::Invite), 'change' => self::linkOf($account, LinkPurpose::EmailChange, newEmail: 'new@example.org'), 'reset' => self::linkOf($account, LinkPurpose::Reset)];
        self::linkOf($other, LinkPurpose::Reset);
        $this->device($account);
        $this->device($other);
        $session = $this->sessionOf('active' === $state ? self::ADDRESS : null);
        // The trash is the customer's, the account is the person's.
        $target = static fn (string $action): string => (\in_array($action, ['trash', 'restore'], true) ? $ids['customer'] : self::mainOf($ids['customer'])) . '/' . $action;

        self::assertSame(200, self::staffPost($this->staff, $target($end), ['version' => 1])->getStatusCode());
        self::assertSame([$between, 'deactivate' === $end ? $state : null, 2], $this->account($account));
        $this->assertNothingLives($account, $links, $session);
        self::assertSame([['reset'], 1], [self::openLinks($other), $this->devices($other)], 'Another customer is not concerned.');
        self::assertSame(401, self::customerSignIn($this->staff, self::ADDRESS)->getStatusCode());

        self::assertSame(200, self::staffPost($this->staff, $target($back), ['version' => 2])->getStatusCode());
        [$status, $from] = $this->account($account);
        self::assertSame([$state, null], [$status, $from], 'The state from before.');
        $this->assertNothingLives($account, $links, $session);
        self::assertSame('active' === $state ? 200 : 401, self::customerSignIn($this->staff, self::ADDRESS)->getStatusCode(), 'An active customer signs in again, with the old password.');

        if ('invited' === $state) {
            self::assertSame(202, self::staffPost($this->staff, self::mainOf($ids['customer']) . '/invite/resend', ['version' => 3])->getStatusCode(), 'An invited one gets a new link.');
            self::assertSame(204, self::invitationAccept($this->staff, self::tokenOf(self::mailsOf('account-invitation')[0]))->getStatusCode());
        }
    }

    /** A mail that still waits when the access ends does not go out with a link that is dead, also after the way back. */
    public function testAQueuedMailOfAnEndedLinkIsRefusedAtDispatch(): void
    {
        $invited = self::staffPost($this->staff, 'invitations', ['mainPerson' => ['email' => 'invited@example.org']])->toArray();
        self::customerWith(self::ADDRESS);
        self::customerForgot($this->staff, self::ADDRESS);
        self::handleResetRequests();
        $active = (string) self::db()->fetchOne('SELECT customer_id FROM customer_person WHERE email = ?', [self::ADDRESS]);

        foreach (['deactivate', 'reactivate'] as $i => $action) {
            self::assertSame(200, self::staffPost($this->staff, self::mainOf($invited['id']) . '/' . $action, ['version' => $invited['version'] + $i])->getStatusCode());
        }

        foreach (['trash', 'restore'] as $i => $action) {
            self::assertSame(200, self::staffPost($this->staff, $active . '/' . $action, ['version' => 1 + $i])->getStatusCode());
        }
        self::assertSame(['cancelled', 'invitation_ended'], self::deliver(self::mailsOf('account-invitation')[0]));
        self::assertSame(['cancelled', 'password_reset_ended'], self::deliver(self::mailsOf('password-reset')[0]));
    }

    /** Accounts of the records move carry no origin; a value nobody knows is refused. */
    public function testAReactivationWithoutAStoredOriginFollowsThePassword(): void
    {
        $used = self::customerWith('used@example.org', 'deactivated');
        $never = self::customerWith('never@example.org', 'deactivated');
        self::db()->executeStatement('UPDATE customer_account SET password_hash = NULL WHERE id = ?', [$never['account']]);
        self::staffPost($this->staff, self::mainOf($used['customer']) . '/reactivate', ['version' => 1]);
        self::staffPost($this->staff, self::mainOf($never['customer']) . '/reactivate', ['version' => 1]);
        self::assertSame(['active', 'invited'], [$this->account((string) $used['account'])[0], $this->account((string) $never['account'])[0]]);

        foreach (['paused', 'deactivated'] as $origin) {
            $odd = self::customerWith($origin . '@example.org', 'deactivated');
            self::db()->executeStatement('UPDATE customer_account SET deactivated_from = ? WHERE id = ?', [$origin, $odd['account']]);
            $before = self::everything();
            self::assertSame('state_conflict', self::staffPost($this->staff, self::mainOf($odd['customer']) . '/reactivate', ['version' => 1])->toArray(false)['code']);
            self::assertSame($before, self::everything());
        }
    }

    /** The customer hears of it on request only, and only when they can sign in again. */
    public function testAReactivationTellsTheCustomerOnRequest(): void
    {
        $quiet = self::customerWith('quiet@example.org', 'deactivated');
        $told = self::customerWith('told@example.org', 'deactivated');
        $never = self::customerWith('never@example.org', 'deactivated');
        self::db()->executeStatement("UPDATE customer_account SET deactivated_from = 'invited' WHERE id = ?", [$never['account']]);
        self::staffPost($this->staff, self::mainOf($quiet['customer']) . '/reactivate', ['version' => 1]);
        self::assertSame([], self::mailsOf('account-reactivated'));

        foreach ([$told, $never] as $ids) {
            self::assertSame(200, self::staffPost($this->staff, self::mainOf($ids['customer']) . '/reactivate', ['version' => 1, 'notify' => true])->getStatusCode());
        }
        self::assertSame([$told['account']], array_map(static fn (\App\Core\Mail\Domain\MailIntent $mail): ?string => $mail->accountOwnerId, self::mailsOf('account-reactivated')));

        // A full queue drops the mail, not the reactivation.
        $late = self::customerWith('late@example.org', 'deactivated');
        self::db()->executeStatement('UPDATE settings SET budget_queue_max = 0');
        self::getContainer()->get(EntityManagerInterface::class)->clear();
        self::assertSame(200, self::staffPost($this->staff, self::mainOf($late['customer']) . '/reactivate', ['version' => 1, 'notify' => true])->getStatusCode());
        self::assertSame(['active', 1], [$this->account((string) $late['account'])[0], \count(self::mailsOf('account-reactivated'))]);
    }

    /** Guest, wrong state, old version, trash, permission: refused, and not one row changed. */
    public function testARefusedChangeLeavesTheAccountAsItWas(): void
    {
        $active = self::customerWith(self::ADDRESS)['customer'];
        $shut = self::customerWith('shut@example.org', 'deactivated')['customer'];
        $guest = self::customerWith('guest@example.org', null)['customer'];
        $trash = self::customerWith('trash@example.org', 'active', 'trash')['customer'];
        $odd = self::customerWith('odd@example.org');
        self::db()->executeStatement("UPDATE customer_account SET status = 'paused' WHERE id = ?", [$odd['account']]);
        $before = self::everything();

        foreach ([
            [$guest, 'deactivate', 409], [$guest, 'reactivate', 409], [$shut, 'deactivate', 409], [$active, 'reactivate', 409],
            [$odd['customer'], 'deactivate', 409], [$odd['customer'], 'reactivate', 409], [$trash, 'deactivate', 404], [$trash, 'reactivate', 404],
            [Uuid::v7()->toRfc4122(), 'deactivate', 404],
        ] as [$id, $action, $expected]) {
            self::assertSame($expected, self::staffPost($this->staff, self::mainOf($id) . '/' . $action, ['version' => 1])->getStatusCode(), $id . ' ' . $action);
        }
        $stale = self::staffPost($this->staff, self::mainOf($active) . '/deactivate', ['version' => 5]);
        self::assertSame([409, 'version_conflict', 1], [$stale->getStatusCode(), $stale->toArray(false)['code'], $stale->toArray(false)['currentVersion']]);

        foreach ([['version' => 1, 'notify' => true], ['version' => '1'], ['items' => []]] as $body) {
            self::assertSame(422, self::staffPost($this->staff, self::mainOf($active) . '/deactivate', $body)->getStatusCode());
        }
        self::assertSame(422, self::staffPost($this->staff, self::mainOf($shut) . '/reactivate', ['version' => 1, 'notify' => 'yes'])->getStatusCode());
        self::signInAs($this->staff, self::staff('editor@example.org', profiles: [Profile::Editorial]));

        foreach ([self::mainOf($active) . '/deactivate' => ['version' => 1], self::mainOf($shut) . '/reactivate' => ['version' => 1], 'bulk/deactivate' => ['items' => [['id' => $active, 'version' => 1]]], 'bulk/reactivate' => ['items' => [['id' => $shut, 'version' => 1]]]] as $action => $body) {
            self::assertSame(403, self::staffPost($this->staff, $action, $body)->getStatusCode());
        }
        $after = self::everything();
        self::assertSame([$before['customer'], $before['customer_person'], $before['customer_account'], $before['mail_intent']], [$after['customer'], $after['customer_person'], $after['customer_account'], $after['mail_intent']]);
    }

    /** One transaction: after a failure in the middle the customer is still active, every link and device lives, and the step can be repeated. */
    #[TestWith(['deactivate'])]
    #[TestWith(['trash'])]
    public function testAFailureInTheMiddleTakesEverythingBack(string $action): void
    {
        $ids = self::customerWith(self::ADDRESS);
        $account = (string) $ids['account'];
        $path = ('trash' === $action ? $ids['customer'] : self::mainOf($ids['customer'])) . '/' . $action;
        self::linkOf($account, LinkPurpose::Reset);
        $this->device($account);
        $before = self::everything();
        $this->links->afterRevokeAll = static function () use ($account): never {
            self::assertSame([], self::openLinks($account), 'The first half of the step is done.');

            throw new \RuntimeException('The store fails.');
        };
        self::assertSame(500, self::staffPost($this->staff, $path, ['version' => 1])->getStatusCode());
        self::assertSame($before, self::everything());
        $this->links->afterRevokeAll = null;
        // The next request has an entity manager of its own.
        self::getContainer()->get('doctrine')->resetManager();
        self::assertSame(200, self::staffPost($this->staff, $path, ['version' => 1])->getStatusCode());
        self::assertSame([[], 0], [self::openLinks($account), $this->devices($account)]);
    }

    /** @return iterable<string, array{'deactivate'|'reactivate', 'active'|'deactivated', string}> the action, the state before it, what changes in spite of the lock */
    public static function lostWrites(): iterable
    {
        foreach (['deactivate' => 'active', 'reactivate' => 'deactivated'] as $action => $state) {
            yield $action . ', the customer changed' => [$action, $state, 'UPDATE customer SET revision = 7 WHERE id = ?'];

            yield $action . ', the account changed' => [$action, $state, 'UPDATE customer_account SET security_version = 9 WHERE person_id = (SELECT main_person_id FROM customer WHERE id = ?)'];
        }
    }

    /**
     * A lost compare and set refuses its row alone: nothing of the step stays, also not the raised revision, and the rows
     * after it go on with the same entity manager.
     *
     * @param 'deactivate'|'reactivate' $action
     * @param 'active'|'deactivated'    $state
     */
    #[DataProvider('lostWrites')]
    public function testALostWriteRefusesItsRowAndNoOther(string $action, string $state, string $change): void
    {
        $lost = self::customerWith(self::ADDRESS, $state);
        $next = self::customerWith('next@example.org', $state);
        self::linkOf((string) $lost['account'], LinkPurpose::Reset);
        $before = null;
        $this->competitor = static function () use ($change, $lost, &$before): void {
            self::db()->executeStatement($change, [$lost['customer']]);
            $before = self::everything();
        };
        $results = self::staffPost($this->staff, 'bulk/' . $action, ['items' => [['id' => $lost['customer'], 'version' => 1], ['id' => $next['customer'], 'version' => 1]], ...('reactivate' === $action ? ['notify' => true] : [])])->toArray()['results'];
        self::assertSame([['id' => $lost['customer'], 'status' => 'failed', 'code' => 'version_conflict'], ['id' => $next['customer'], 'status' => 'ok']], $results);
        self::assertNotNull($before);
        $after = self::everything();

        foreach (['customer' => ['id', 'customer'], 'customer_person' => ['customer_id', 'customer'], 'customer_account' => ['person_id', 'person']] as $table => [$column, $id]) {
            $ofLost = static fn (array $rows): array => array_values(array_filter($rows[$table], static fn (array $row): bool => $row[$column] === $lost[$id]));
            self::assertSame($ofLost($before), $ofLost($after), $table);
        }
        self::assertSame(['reset'], self::openLinks((string) $lost['account']));
        self::assertCount('reactivate' === $action ? 1 : 0, self::mailsOf('account-reactivated'), 'The mail of the other row only.');
    }

    /** Only an active account has sessions. An invited customer would lose the invitation, and nobody would say so. */
    public function testEndingSessionsLeavesEveryOtherAccountAlone(): void
    {
        $invited = self::staffPost($this->staff, 'invitations', ['mainPerson' => ['email' => 'invited@example.org']])->toArray()['id'];
        $others = [$invited, self::customerWith('shut@example.org', 'deactivated')['customer'], self::customerWith('guest@example.org', null)['customer']];
        $odd = self::customerWith('odd@example.org');
        self::db()->executeStatement("UPDATE customer_account SET status = 'paused' WHERE id = ?", [$odd['account']]);
        $before = self::everything();

        foreach ([...$others, $odd['customer']] as $id) {
            $refused = self::staffPost($this->staff, self::mainOf($id) . '/end-sessions', []);
            self::assertSame([409, 'state_conflict'], [$refused->getStatusCode(), $refused->toArray(false)['code']]);
        }
        self::assertSame($before, self::everything());
        self::getContainer()->get(SwitchableTransportFactory::class)->use(new RecordingTransport());
        $mail = self::mailsOf('account-invitation')[0];
        self::assertSame(['accepted', null], self::deliver($mail), 'The invitation still goes out.');
        self::assertSame(204, self::invitationAccept($this->staff, self::tokenOf($mail))->getStatusCode(), 'And it still works.');
    }

    /** L-STAFFMAIL: a second notice within 15 minutes is refused aloud; the reactivation itself never waits. */
    public function testStaffTellACustomerOfAReactivationOnceInFifteenMinutes(): void
    {
        $ids = self::customerWith(self::ADDRESS, 'deactivated');
        $id = (string) $ids['customer'];
        $other = (string) self::customerWith('other@example.org', 'deactivated')['customer'];
        $post = fn (string $action, int $version, array $more = []): ResponseInterface => self::staffPost($this->staff, self::mainOf($id) . '/' . $action, ['version' => $version, ...$more]);
        self::getContainer()->get(SwitchableTransportFactory::class)->use(new RecordingTransport());
        self::assertSame(200, $post('reactivate', 1, ['notify' => true])->getStatusCode());
        self::assertSame(['accepted', null], self::deliver(self::mailsOf('account-reactivated')[0]));
        self::assertSame(200, $post('deactivate', 2)->getStatusCode());
        $this->clock->advance(300);
        // The device of the staff member notes its use; from here on the clock stands.
        self::assertSame(200, $this->staff->request('GET', '/api/me')->getStatusCode());
        $before = self::everything();

        $refused = $post('reactivate', 3, ['notify' => true]);
        self::assertSame([429, 'rate_limited', [['field' => 'mail', 'code' => 'recent']], ['600']], [$refused->getStatusCode(), $refused->toArray(false)['code'], $refused->toArray(false)['violations'], $refused->getHeaders(false)['retry-after']]);
        self::assertSame($before, self::everything());

        $bulk = self::staffPost($this->staff, 'bulk/reactivate', ['items' => [['id' => $id, 'version' => 3], ['id' => $other, 'version' => 1]], 'notify' => true]);
        self::assertSame([['id' => $id, 'status' => 'skipped', 'code' => 'notified', 'retryAfter' => 600], ['id' => $other, 'status' => 'ok']], $bulk->toArray()['results'], 'One row waits, the next is told.');

        self::assertSame(200, $post('reactivate', 3)->getStatusCode(), 'Without the mail there is nothing to wait for.');
        self::assertSame(200, $post('deactivate', 4)->getStatusCode());
        $this->clock->advance(600);
        self::assertSame(200, $post('reactivate', 5, ['notify' => true])->getStatusCode());
        self::assertCount(3, self::mailsOf('account-reactivated'));
    }

    /** @return iterable<string, array{list<string>, ?string}> what happens while the notice waits, and why it stays unsent */
    public static function whileTheNoticeWaits(): iterable
    {
        yield 'nothing' => [[], null];

        yield 'staff shut the account again' => [['deactivate'], 'account_inactive'];

        yield 'staff shut the account and open it again without a notice' => [['deactivate', 'reactivate'], 'account_changed'];

        yield 'staff move the customer to the trash' => [['trash'], 'account_inactive'];

        yield 'staff move the customer to the trash and restore them' => [['trash', 'restore'], 'account_changed'];

        yield 'the customer area is switched off' => [['off'], 'account_inactive'];

        yield 'the customer area is switched off and on again' => [['off', 'on'], null];
    }

    /**
     * "Your account works again" goes out only while it does, and only for the reactivation staff asked it for.
     *
     * @param list<string> $changes
     */
    #[DataProvider('whileTheNoticeWaits')]
    public function testTheNoticeOfAReactivationBelongsToThatReactivation(array $changes, ?string $reason): void
    {
        self::getContainer()->get(SwitchableTransportFactory::class)->use(new RecordingTransport());
        $id = (string) self::customerWith(self::ADDRESS, 'deactivated')['customer'];
        self::assertSame(200, self::staffPost($this->staff, self::mainOf($id) . '/reactivate', ['version' => 1, 'notify' => true])->getStatusCode());

        foreach ($changes as $done => $change) {
            match ($change) {
                'off', 'on' => self::customerAreaOn('on' === $change),
                default     => self::assertSame(200, self::staffPost($this->staff, (\in_array($change, ['trash', 'restore'], true) ? $id : self::mainOf($id)) . '/' . $change, ['version' => 2 + $done])->getStatusCode()),
            };
        }
        self::assertSame(null === $reason ? ['accepted', null] : ['cancelled', $reason], self::deliver(self::mailsOf('account-reactivated')[0]));
    }

    /** L-STAFFMAIL: a notice that still waits belongs to an earlier reactivation. It reaches nobody and holds back no other. */
    #[TestWith([false], 'the old one still waits')]
    #[TestWith([true], 'the old one was cancelled')]
    public function testANoticeThatWillNeverGoOutDoesNotHoldBackTheNext(bool $cancelled): void
    {
        $transport = new RecordingTransport();
        self::getContainer()->get(SwitchableTransportFactory::class)->use($transport);
        $id = (string) self::customerWith(self::ADDRESS, 'deactivated')['customer'];
        self::assertSame(200, self::staffPost($this->staff, self::mainOf($id) . '/reactivate', ['version' => 1, 'notify' => true])->getStatusCode());
        self::assertSame(200, self::staffPost($this->staff, self::mainOf($id) . '/deactivate', ['version' => 2])->getStatusCode());
        $old = self::mailsOf('account-reactivated')[0];

        if ($cancelled) {
            self::assertSame(['cancelled', 'account_inactive'], self::deliver($old));
        }
        self::assertSame(200, self::staffPost($this->staff, self::mainOf($id) . '/reactivate', ['version' => 3, 'notify' => true])->getStatusCode());

        foreach (self::mailsOf('account-reactivated') as $mail) {
            self::assertSame($mail->id !== $old->id ? ['accepted', null] : ['cancelled', $cancelled ? 'account_inactive' : 'account_changed'], self::deliver($mail));
        }
        self::assertCount(1, $transport->accepted, 'The customer is told once.');
    }

    /** One result per row; whoever has nothing to do is `skipped`, and one refused row stops nobody. */
    public function testBulkSkipsWhatHasNothingToDo(): void
    {
        $rows = [
            'active'      => self::customerWith('active@example.org')['customer'],
            'invited'     => self::customerWith('invited@example.org', 'invited')['customer'],
            'deactivated' => self::customerWith('deactivated@example.org', 'deactivated')['customer'],
            'guest'       => self::customerWith('guest@example.org', null)['customer'],
            'trash'       => self::customerWith('trash@example.org', 'active', 'trash')['customer'],
            'stale'       => self::customerWith('stale@example.org')['customer'],
            'unknown'     => Uuid::v7()->toRfc4122(),
        ];
        $items = array_map(static fn (string $name, string $id): array => ['id' => $id, 'version' => 'stale' === $name ? 9 : 1], array_keys($rows), $rows);

        $invalid = self::staffPost($this->staff, 'bulk/deactivate', ['items' => (object) $items]);
        self::assertSame(422, $invalid->getStatusCode());
        self::assertSame('validation', $invalid->toArray(false)['code']);

        $response = self::staffPost($this->staff, 'bulk/deactivate', ['items' => $items]);
        self::assertSame(200, $response->getStatusCode());
        self::assertSame([
            ['id' => $rows['active'], 'status' => 'ok'],
            ['id' => $rows['invited'], 'status' => 'ok'],
            ['id' => $rows['deactivated'], 'status' => 'skipped', 'code' => 'deactivated'],
            ['id' => $rows['guest'], 'status' => 'skipped', 'code' => 'no_account'],
            ['id' => $rows['trash'], 'status' => 'skipped', 'code' => 'trash'],
            ['id' => $rows['stale'], 'status' => 'failed', 'code' => 'version_conflict'],
            ['id' => $rows['unknown'], 'status' => 'failed', 'code' => 'not_found'],
        ], $response->toArray()['results']);

        $back = self::staffPost($this->staff, 'bulk/reactivate', ['items' => [['id' => $rows['active'], 'version' => 2], ['id' => $rows['invited'], 'version' => 2], ['id' => $rows['stale'], 'version' => 1]], 'notify' => true]);
        self::assertSame([['ok', null], ['ok', null], ['skipped', 'not_deactivated']], array_map(static fn (array $row): array => [$row['status'], $row['code'] ?? null], $back->toArray()['results']));
        self::assertCount(1, self::mailsOf('account-reactivated'), 'The invited one cannot sign in yet and hears nothing.');

        foreach ([['items' => []], ['items' => [['id' => $rows['active']]]], ['items' => [['id' => $rows['active'], 'version' => 1], ['id' => strtoupper($rows['active']), 'version' => 1]]], ['items' => [['id' => $rows['active'], 'version' => 1]], 'notify' => 1]] as $body) {
            self::assertSame(422, self::staffPost($this->staff, 'bulk/reactivate', $body)->getStatusCode());
        }
        self::assertSame(422, self::staffPost($this->staff, 'bulk/deactivate', ['items' => [['id' => $rows['active'], 'version' => 1]], 'notify' => true])->getStatusCode(), 'Nobody is told of a deactivation.');
    }

    /** @param array<mixed> $options */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new PersonKernel('test', true);
    }

    /**
     * @param array<string, string>     $links   the raw tokens by kind
     * @param array<string, mixed>|null $session the cookie of a session from before, null without one
     */
    private function assertNothingLives(string $account, array $links, ?array $session): void
    {
        self::assertSame([[], 0], [self::openLinks($account), $this->devices($account)]);
        self::assertSame(410, self::invitationCheck($this->staff, $links['invite'])->getStatusCode());
        self::assertSame(410, self::customerResetCheck($this->staff, $links['reset'])->getStatusCode());

        try {
            // The route asks for a session first. Asked for the account itself the link is as dead as the others.
            self::getContainer()->get(ConfirmCustomerEmailChange::class)->check('198.51.100.77', $links['change'], $account);
            self::fail('The link for the new address lives.');
        } catch (Rejected $refused) {
            self::assertSame(Rejection::LinkInvalid, $refused->reason);
        }

        if (null !== $session) {
            $jar = $this->staff->getKernelBrowser()->getCookieJar();
            $jar->set(new \Symfony\Component\BrowserKit\Cookie($session['name'], $session['value'], null, '/', 'localhost'));
            self::assertSame(401, $this->staff->request('GET', '/api/customer/me')->getStatusCode(), 'The session from before.');
        }
    }

    /** @return array{name: string, value: string}|null the session cookie of a signed-in customer */
    private function sessionOf(?string $email): ?array
    {
        if (null === $email) {
            return null;
        }
        self::assertSame(200, self::customerSignIn($this->staff, $email)->getStatusCode());
        self::assertSame(200, $this->staff->request('GET', '/api/customer/me')->getStatusCode());

        foreach ($this->staff->getKernelBrowser()->getCookieJar()->all() as $cookie) {
            if (str_ends_with($cookie->getName(), 'bx_customer')) {
                return ['name' => $cookie->getName(), 'value' => $cookie->getValue()];
            }
        }

        throw new \LogicException('A signed-in customer has a session cookie.');
    }

    /** @return array{string, ?string, int} state, the state a deactivation ended, security version */
    private function account(string $id): array
    {
        $row = (array) self::db()->fetchAssociative('SELECT status, deactivated_from, security_version FROM customer_account WHERE id = ?', [$id]);

        return [(string) $row['status'], null === $row['deactivated_from'] ? null : (string) $row['deactivated_from'], (int) $row['security_version']];
    }

    private function device(string $account): void
    {
        self::db()->insert('remember_device', ['id' => Uuid::v7()->toRfc4122(), 'user_id' => $account, 'label' => 'Browser', 'entry' => 'account', 'created_at' => time() - 10, 'last_used_at' => time() - 10, 'expires_at' => time() + 3600, 'security_version' => 1], ['created_at' => ParameterType::INTEGER, 'last_used_at' => ParameterType::INTEGER, 'expires_at' => ParameterType::INTEGER, 'security_version' => ParameterType::INTEGER]);
    }

    private function devices(string $account): int
    {
        return (int) self::db()->fetchOne('SELECT COUNT(*) FROM remember_device WHERE user_id = ?', [$account]);
    }
}
