<?php

declare(strict_types=1);

namespace App\Tests\Functional\CustomerAccount;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\CustomerAccount\Infrastructure\Scheduler\ExpireRegistrationsTask;
use App\Core\Identity\Application\AccountErasureLedger;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Identity\Application\ReplayAccountErasures;
use App\Core\Identity\Domain\Profile;
use App\Core\Mail\Application\SendMailIntent;
use App\Core\Mail\Infrastructure\Messenger\SendMailIntentHandler;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\ModuleStates;
use App\Core\Shared\Module\ModuleRegistry;
use App\Core\Site\Application\GetLegalPage;
use App\Core\Site\Infrastructure\Persistence\OperatorSeeder;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\AccountErasureRecorder;
use App\Tests\Support\CustomerAccounts;
use App\Tests\Support\CustomerRegistrations;
use App\Tests\Support\MutableClock;
use App\Tests\Support\PersonKernel;
use App\Tests\Support\RecordingTransport;
use App\Tests\Support\SampleRows;
use App\Tests\Support\SpyPasswordHasher;
use App\Tests\Support\StaffAccounts;
use App\Tests\Support\SwitchableTransportFactory;
use Monolog\Handler\TestHandler;
use Monolog\LogRecord;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\TestWith;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Component\Security\Core\Authentication\Token\RememberMeToken;
use Symfony\Component\Security\Core\Authentication\Token\TokenInterface;
use Symfony\Component\Uid\Uuid;
use Symfony\Contracts\HttpClient\ResponseInterface;

/**
 * Registrations in the administration and what the daily task and a restore do with them (#2512; plan 31, 6.3 and
 * 8.1, R-31-24, R-31-43, R-31-96, R-31-97, R-31-99, AK-31-29).
 */
#[Group('critical')]
final class RegistrationAdministrationTest extends ApiTestCase
{
    use CustomerAccounts;
    use CustomerRegistrations;
    use SampleRows;
    use StaffAccounts;

    private const string PATH = '/api/admin/customer-registrations';

    private const string ADDRESS = 'canary-9b0e@example.org';

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    private Client $client;

    private MutableClock $clock;

    private string $admin;

    private AccountErasureRecorder $ledger;

    #[\Override]
    protected function setUp(): void
    {
        $this->client = self::createClient([], ['headers' => ['Accept' => 'application/json']]);
        $this->client->disableReboot();
        $this->clock = new MutableClock();
        $this->ledger = new AccountErasureRecorder();
        self::getContainer()->set(Clock::class, $this->clock);
        self::getContainer()->set(PasswordHasher::class, new SpyPasswordHasher());
        self::getContainer()->set(AccountErasureLedger::class, $this->ledger);
        self::getContainer()->get(SettingsSeeder::class)->seed();
        self::customerAreaOn();
        self::registrationMode('open');
        $this->admin = self::staff('operator@example.org');
        self::signInAs($this->client, $this->admin);
    }

    public function testStaffListFilterAndSearchRegistrations(): void
    {
        $pending = self::registrationOf(self::ADDRESS, firstName: 'Petra');
        $expired = self::registrationOf('elsa@example.org', 'expired', '2031-02-01 09:00:00', 2, 'Elsa');
        $trashed = self::registrationOf('tom@example.org', 'trash', '2031-01-01 09:00:00', 2, 'Łukasz');

        $list = $this->client->request('GET', self::PATH);
        self::assertStringContainsString('no-store', $list->getHeaders()['cache-control'][0]);
        self::assertSame([$pending, $expired], array_column($list->toArray()['items'], 'id'), 'The newest first, without the trash.');
        self::assertSame([2, 1, 1, 25, ['all' => 2, 'pending' => 1, 'expired' => 1, 'trash' => 1]], [$list->toArray()['total'], $list->toArray()['page'], $list->toArray()['pages'], $list->toArray()['size'], $list->toArray()['counts']]);
        self::assertSame([
            'id'            => $pending,
            'email'         => self::ADDRESS,
            'firstName'     => 'Petra',
            'lastName'      => 'Registrant',
            'locale'        => 'en',
            'status'        => 'pending',
            'linkExpiresAt' => '2031-03-06T09:00:00+00:00',
            'pendingSince'  => '2031-03-04T09:00:00+00:00',
            'createdAt'     => '2031-03-04T09:00:00+00:00',
            'version'       => 1,
        ], $list->toArray()['items'][0]);
        self::assertStringNotContainsString(hash('sha256', $pending), $list->getContent(), 'No form of the token leaves the server.');

        foreach ([['status=trash', [$trashed]], ['status=expired', [$expired]], ['status=pending', [$pending]], ['q=petra%20reg', [$pending]], ['status=trash&q=' . rawurlencode('Łukasz'), [$trashed]], ['status=trash&q=' . rawurlencode('łukasz reg'), [$trashed]], ['q=EXAMPLE.org&sort=email&direction=asc', [$pending, $expired]], ['q=%25', []], ['size=20&page=2', []]] as [$query, $ids]) {
            self::assertSame($ids, array_column($this->client->request('GET', self::PATH . '?' . $query)->toArray()['items'], 'id'), $query);
        }

        foreach (['status=active', 'sort=token', 'direction=up', 'size=7', 'q=' . str_repeat('x', 201), 'q[]=x'] as $query) {
            self::assertSame(422, $this->client->request('GET', self::PATH . '?' . $query)->getStatusCode(), $query);
        }
    }

    /**
     * The date of the list is the planned end of the link and no promise: the same link is refused earlier for reasons
     * the list does not know (R-31-50).
     *
     * @param 'invitation'|'trash'|'account' $since what happened after the mail: only invited people may register, the
     *                                              customer is in the trash, or the address has an account
     */
    #[TestWith(['invitation'])]
    #[TestWith(['trash'])]
    #[TestWith(['account'])]
    public function testTheListNamesThePlannedEndOfALinkThatIsRefusedAlready(string $since): void
    {
        self::customerRegister($this->client, self::ADDRESS);
        $token = self::tokenOf(self::mailsOf('account-confirm')[0]);
        $listed = fn (): array => array_map(static fn (array $one): array => [$one['status'], $one['linkExpiresAt']], $this->client->request('GET', self::PATH)->toArray()['items']);
        self::assertSame([200, [['pending', '2031-03-06T10:00:00+00:00']]], [self::customerConfirmCheck($this->client, $token)->getStatusCode(), $listed()]);

        match ($since) {
            'invitation' => self::registrationMode('invitation'),
            'trash'      => self::customerWith(self::ADDRESS, null, 'trash'),
            'account'    => self::customerWith(self::ADDRESS),
        };
        self::assertSame([410, [['pending', '2031-03-06T10:00:00+00:00']]], [self::customerConfirmCheck($this->client, $token)->getStatusCode(), $listed()]);
    }

    public function testTrashRestoreAndDeletionFollowTheStatesAndTheVersion(): void
    {
        $id = self::registrationOf(self::ADDRESS);
        self::assertSame('state_conflict', $this->act($id, 'restore', 1)->toArray(false)['code'], 'Only from the trash.');
        self::assertSame([409, 'state_conflict'], [$this->act($id, null, 1)->getStatusCode(), $this->act($id, null, 1)->toArray(false)['code']], 'A pending one goes to the trash first.');

        $stale = $this->act($id, 'trash', 7);
        self::assertSame([409, 'version_conflict', 1], [$stale->getStatusCode(), $stale->toArray(false)['code'], $stale->toArray(false)['currentVersion']]);
        $trashed = $this->act($id, 'trash', 1);
        self::assertSame([200, 'trash', 2, null], [$trashed->getStatusCode(), $trashed->toArray()['status'], $trashed->toArray()['version'], $trashed->toArray()['linkExpiresAt']]);
        self::assertSame([null, null, null], $this->link($id), 'Address reservation, hash and expiry are gone.');
        self::assertSame('state_conflict', $this->act($id, 'trash', 2)->toArray(false)['code']);

        $this->pass(5);
        $restored = $this->act($id, 'restore', 2);
        self::assertSame([200, 'pending', 3, null, '2031-03-09T10:00:00+00:00'], [$restored->getStatusCode(), $restored->toArray()['status'], $restored->toArray()['version'], $restored->toArray()['linkExpiresAt'], $restored->toArray()['pendingSince']], 'New days and no link (R-31-97).');

        // The list sorts by the date it shows: restored today, it comes before one that registered after it.
        $later = self::registrationOf('later@example.org', since: '2031-03-07 09:00:00');

        foreach (['sort=created' => [$id, $later], 'sort=created&direction=asc' => [$later, $id]] as $query => $ids) {
            self::assertSame($ids, array_column($this->client->request('GET', self::PATH . '?' . $query)->toArray()['items'], 'id'), $query);
        }

        self::assertSame(200, $this->act($id, 'trash', 3)->getStatusCode());
        $deleted = $this->act($id, null, 4);
        self::assertSame([204, ''], [$deleted->getStatusCode(), $deleted->getContent()]);
        self::assertSame([$id], $this->ledger->recorded);
        self::assertNull(self::registrationRow($id));
        self::assertSame(404, $this->act($id, null, 4)->getStatusCode());
        // One the task ended is deleted directly (section 8.1).
        $expired = self::registrationOf(self::ADDRESS, 'expired', generation: 2);
        self::assertSame(204, $this->act($expired, null, 2)->getStatusCode());

        foreach (['[]', '{}', '{"version":"1"}', '{"version":0}', '{"version":1,"email":"x"}', '{"\u0000version":1}'] as $body) {
            self::assertContains($this->client->request('POST', self::PATH . '/' . $id . '/trash', $this->options($body))->getStatusCode(), [400, 422], $body);
        }
    }

    /** AK-31-29, first half: beside another pending one, and after that one expired, with the old mail still queued. */
    public function testARestoreYieldsToAnotherPendingRegistrationAndToAnAccount(): void
    {
        $transport = new RecordingTransport();
        self::getContainer()->get(SwitchableTransportFactory::class)->use($transport);
        self::customerRegister($this->client, self::ADDRESS);
        $id = (string) self::db()->fetchOne('SELECT id FROM customer_registration');
        $mail = self::mailsOf('account-confirm')[0];
        $token = self::tokenOf($mail);
        self::assertSame(200, $this->act($id, 'trash', 1)->getStatusCode());
        $other = self::registrationOf(self::ADDRESS);

        $refused = $this->act($id, 'restore', 2);
        self::assertSame([409, 'state_conflict', [['field' => 'email', 'code' => 'pending']]], [$refused->getStatusCode(), $refused->toArray(false)['code'], $refused->toArray(false)['violations']]);
        self::assertSame(['trash', 2], [self::registrationRow($id)['status'] ?? null, (int) (self::registrationRow($id)['generation'] ?? 0)]);

        // The other one reaches the end of its days.
        $this->pass(14);
        self::getContainer()->get(ExpireRegistrationsTask::class)();
        self::assertSame('expired', self::registrationRow($other)['status'] ?? null);
        self::assertSame([200, 'pending', '2031-03-18T10:00:00+00:00'], [$this->act($id, 'restore', 2)->getStatusCode(), self::registrationRow($id)['status'] ?? null, $this->client->request('GET', self::PATH . '?status=pending')->toArray()['items'][0]['pendingSince']]);

        self::assertSame(410, self::customerConfirm($this->client, $token)->getStatusCode(), 'The old link stays dead.');
        (self::getContainer()->get(SendMailIntentHandler::class))(new SendMailIntent($mail->id));
        self::assertSame(['cancelled', 'registration_replaced'], array_values((array) self::db()->fetchAssociative('SELECT status, failure_reason FROM mail_intent WHERE id = ?', [$mail->id])));
        self::assertCount(0, $transport->accepted);

        // The holder registers again: the restored one goes on.
        self::customerRegister($this->client, self::ADDRESS, from: '198.51.100.9');
        self::assertSame(['pending', 4], [self::registrationRow($id)['status'] ?? null, (int) (self::registrationRow($id)['generation'] ?? 0)]);

        foreach (['invited', 'active', 'deactivated'] as $index => $status) {
            $known = self::registrationOf('known' . $index . '@example.org', 'trash', generation: 2);
            self::customerWith('known' . $index . '@example.org', $status);
            $blocked = $this->act($known, 'restore', 2);
            self::assertSame([409, [['field' => 'email', 'code' => 'has_account']]], [$blocked->getStatusCode(), $blocked->toArray(false)['violations']], $status);
        }
    }

    /** R-31-97, and what the dialog of the administration says: no mail, another 14 days, and the old link stays dead. */
    public function testARestoredRegistrationWaitsAnotherFourteenDaysAndItsOldLinkStaysDead(): void
    {
        self::customerRegister($this->client, self::ADDRESS);
        $id = (string) self::db()->fetchOne('SELECT id FROM customer_registration');
        $token = self::tokenOf(self::mailsOf('account-confirm')[0]);
        $this->pass(1);
        self::assertSame([200, 200], [$this->act($id, 'trash', 1)->getStatusCode(), $this->act($id, 'restore', 2)->getStatusCode()]);
        // The mail promises one more day, so the link is dead because staff acted and not because of its age.
        self::assertSame([410, 410], [self::customerConfirmCheck($this->client, $token)->getStatusCode(), self::customerConfirm($this->client, $token)->getStatusCode()]);
        self::assertCount(1, self::mailsOf('account-confirm'), 'Restoring sends nothing.');

        $task = self::getContainer()->get(ExpireRegistrationsTask::class);
        $statuses = [];

        foreach (['a second before the end' => 14 * 86400 - 1, 'at the end' => 1] as $moment => $seconds) {
            $this->clock->advance($seconds);
            $task();
            $statuses[$moment] = self::registrationRow($id)['status'] ?? null;
        }
        self::assertSame(['a second before the end' => 'pending', 'at the end' => 'expired'], $statuses);
    }

    /** R-31-99, AK-31-29, second half: ledger first, then the row and every mail; and the same again after a restore. */
    public function testDeletionLeavesNoTraceOfTheAddressAlsoAfterAReplay(): void
    {
        self::customerRegister($this->client, self::ADDRESS, ['firstName' => 'Nora']);
        $id = (string) self::db()->fetchOne('SELECT id FROM customer_registration');
        self::assertSame(200, $this->act($id, 'trash', 1)->getStatusCode());
        // Somebody asks again while it lies in the trash: a notice without an owner in the payload.
        $this->clock->advance(901);
        self::customerRegister($this->client, self::ADDRESS);
        $notice = self::mailsOf('account-closed')[0];
        self::assertSame([null, [$id, 'signup']], [$notice->accountOwnerId, array_values((array) self::db()->fetchAssociative('SELECT user_id, entry FROM reset_mail_record WHERE id = ?', [$notice->recordId]))]);
        self::db()->insert('mail_suppression', ['id' => Uuid::v7()->toRfc4122(), 'address' => self::ADDRESS, 'reason' => 'hard_bounce', 'status_code' => '5.1.1', 'created_at' => '2031-03-04 10:00:00']);
        $backup = $this->snapshot();

        $this->ledger->fail = true;
        $refused = $this->act($id, null, 2);
        self::assertSame([503, 'store_unavailable'], [$refused->getStatusCode(), $refused->toArray(false)['code']]);
        self::assertSame($backup, $this->snapshot(), 'Without a ledger entry nothing is deleted.');
        $this->ledger->fail = false;

        self::assertSame(204, $this->act($id, null, 2)->getStatusCode());
        $this->assertNoTrace();
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM mail_suppression'), 'The block of the address stays, without the address.');

        // A backup from before the deletion comes back, and the ledger is replayed.
        $this->restore($backup);
        self::assertSame($backup, $this->snapshot());
        $this->ledger->ids = [Uuid::v7()->toRfc4122(), $id];
        self::getContainer()->get(ReplayAccountErasures::class)('ledger');
        $this->assertNoTrace();
        self::assertSame([$id], $this->ledger->recorded, 'The replay writes no second entry.');
    }

    /**
     * A link that is dead because of a customer must not come back to life when staff erase that customer. The
     * registrations of the address go in the same transaction, and a restored backup loses them with the replay.
     */
    public function testDeletingACustomerTakesTheRegistrationsOfTheAddressAlongAlsoInAReplay(): void
    {
        self::customerRegister($this->client, self::ADDRESS, ['firstName' => 'Nora']);
        $token = self::tokenOf(self::mailsOf('account-confirm')[0]);
        $own = [(string) self::db()->fetchOne('SELECT id FROM customer_registration'), self::registrationOf(self::ADDRESS, 'trash', '2031-02-01 09:00:00', 2)];
        $other = self::registrationOf('other@example.org');
        self::assertSame(200, self::customerConfirmCheck($this->client, $token)->getStatusCode());
        ['customer' => $customer, 'person' => $person] = self::customerWith(self::ADDRESS, 'deactivated', 'trash');
        self::assertSame(410, self::customerConfirmCheck($this->client, $token)->getStatusCode());
        self::db()->insert('mail_suppression', ['id' => Uuid::v7()->toRfc4122(), 'address' => self::ADDRESS, 'reason' => 'hard_bounce', 'status_code' => '5.1.1', 'created_at' => '2031-03-04 10:00:00']);
        $backup = $this->snapshot();
        $delete = fn (): ResponseInterface => $this->client->request('DELETE', '/api/admin/customers/' . $customer, $this->options('{"version":1}'));

        $this->ledger->fail = true;
        self::assertSame(503, $delete()->getStatusCode());
        self::assertSame($backup, $this->snapshot(), 'Without a ledger entry nothing is deleted.');
        $this->ledger->fail = false;

        self::assertSame(204, $delete()->getStatusCode());
        self::assertSame([$other], self::db()->fetchFirstColumn('SELECT id FROM customer_registration'));
        self::assertSame([410, 410], [self::customerConfirmCheck($this->client, $token)->getStatusCode(), self::customerConfirm($this->client, $token)->getStatusCode()]);
        self::assertStringNotContainsString(self::ADDRESS, json_encode($this->snapshot(), \JSON_THROW_ON_ERROR));
        self::assertEqualsCanonicalizing([$customer, $person], \array_slice($this->ledger->recorded, 0, 2), 'The entries of the person and the customer come first (R-31-129).');
        self::assertEqualsCanonicalizing([$customer, $person, ...$own], $this->ledger->recorded);

        $this->restore($backup);
        $this->ledger->ids = $this->ledger->recorded;
        self::getContainer()->get(ReplayAccountErasures::class)('ledger');
        self::assertSame([$other], self::db()->fetchFirstColumn('SELECT id FROM customer_registration'));
        self::assertSame(410, self::customerConfirmCheck($this->client, $token)->getStatusCode());
    }

    /** With both modules off the screen is gone, and "Delete data" of the customer area is the way to the registrations. */
    public function testTheModulesPageDeletesRegistrationsWhileBothModulesAreOff(): void
    {
        $ids = [self::registrationOf(self::ADDRESS), self::registrationOf('trash@example.org', 'trash', generation: 2)];
        self::customerAreaOn(false);
        self::getContainer()->get(ModuleStates::class)->save(ModuleRegistry::CUSTOMERS, false);
        self::assertSame(404, $this->client->request('GET', self::PATH)->getStatusCode());
        self::getContainer()->get(OperatorSeeder::class)->seed();
        // The section on customer accounts belongs to both modules; Customers holds nothing here.
        $disclosed = static fn (): bool => str_contains(self::getContainer()->get(GetLegalPage::class)->render('en', 'privacy', "# Privacy\n\n<!-- section:customers -->Accounts<!-- /section:customers -->", new \DateTimeImmutable())['bodyHtml'] ?? '', 'Accounts');
        self::assertTrue($disclosed(), 'The privacy policy names what is still stored.');
        $path = '/api/admin/modules/customer_account/data';
        $preview = $this->client->request('GET', $path)->toArray();
        self::assertSame([['registrations' => 2], 2, false], [$preview['counts'], $preview['total'], $preview['active']]);
        $body = ['name' => 'Kundenbereich', 'active' => false, 'total' => 2, 'password' => self::PASSWORD];
        self::assertSame(200, $this->client->request('POST', $path, $this->options(json_encode($body, \JSON_THROW_ON_ERROR)))->getStatusCode());
        self::assertSame([0, 0], [$this->client->request('GET', $path)->toArray()['total'], (int) self::db()->fetchOne('SELECT COUNT(*) FROM customer_registration')]);
        self::assertEqualsCanonicalizing($ids, $this->ledger->recorded);
        self::assertFalse($disclosed());
    }

    /**
     * The blocks of an address that somebody still holds stay readable for staff, with the lifted one and who lifted
     * it: when staff delete the registration of a guest or a subscriber or one of two registrations, and when the holder
     * confirms it.
     */
    #[TestWith(['staff delete the registration'])]
    #[TestWith(['staff delete the registration of a subscriber'])]
    #[TestWith(['staff delete one of two registrations'])]
    #[TestWith(['the holder confirms'])]
    public function testTheBlocksOfAnAddressSomebodyHoldsKeepItsName(string $end): void
    {
        self::customerRegister($this->client, self::ADDRESS);
        $id = (string) self::db()->fetchOne('SELECT id FROM customer_registration');
        $token = self::tokenOf(self::mailsOf('account-confirm')[0]);
        match ($end) {
            'staff delete one of two registrations'         => self::registrationOf(self::ADDRESS, 'expired', generation: 2),
            'staff delete the registration of a subscriber' => self::sample(self::db(), 'newsletter_subscriber', ['email' => self::ADDRESS, 'status' => 'confirmed']),
            default                                         => self::customerWith(self::ADDRESS, null),
        };

        foreach ([[null, null], ['2031-03-04 09:30:00', 'an administrator']] as [$lifted, $by]) {
            self::db()->insert('mail_suppression', ['id' => Uuid::v7()->toRfc4122(), 'address' => self::ADDRESS, 'reason' => 'hard_bounce', 'status_code' => '5.1.1', 'created_at' => '2031-03-04 09:00:00', 'lifted_at' => $lifted, 'lifted_by' => $by]);
        }

        if ('the holder confirms' === $end) {
            self::assertSame(204, self::customerConfirm($this->client, $token)->getStatusCode());
        } else {
            self::assertSame([200, 204], [$this->act($id, 'trash', 1)->getStatusCode(), $this->act($id, null, 2)->getStatusCode()]);
        }
        self::assertNull(self::registrationRow($id));
        self::assertSame([[self::ADDRESS, null], [self::ADDRESS, 'an administrator']], self::db()->fetchAllNumeric('SELECT address, lifted_by FROM mail_suppression ORDER BY lifted_by IS NOT NULL'));
    }

    /** @return iterable<string, array{bool, 'staff'|'subscriber'|'customer'|'registration'|'open link'|'expired link'|'nobody'}> whether the blocks keep the name, and who else has the address */
    public static function holders(): iterable
    {
        yield 'a staff account' => [true, 'staff'];

        yield 'a subscriber' => [true, 'subscriber'];

        yield 'a customer' => [true, 'customer'];

        yield 'another registration' => [true, 'registration'];

        yield 'an account that can still confirm it as its new address' => [true, 'open link'];

        yield 'an account that asked for it and can no longer confirm it' => [false, 'expired link'];

        yield 'nobody' => [false, 'nobody'];
    }

    /**
     * A block names the address as long as anybody has it, in whatever area, and its history stays that long too (#2827, #2848).
     * The replay of a restored backup comes to the same end: it asks every area for the id, the accounts first, and
     * they empty the mails while the registration is still there.
     *
     * @param 'staff'|'subscriber'|'customer'|'registration'|'open link'|'expired link'|'nobody' $holder
     */
    #[DataProvider('holders')]
    public function testDeletionAndReplayKeepTheNameOfABlockOnlyWhileSomebodyElseHasTheAddress(bool $named, string $holder): void
    {
        self::customerRegister($this->client, self::ADDRESS, ['firstName' => 'Nora']);
        $id = (string) self::db()->fetchOne('SELECT id FROM customer_registration');
        self::assertSame(200, $this->act($id, 'trash', 1)->getStatusCode());
        // A second mail to the address, a notice that names no owner.
        $this->clock->advance(901);
        self::customerRegister($this->client, self::ADDRESS);
        self::assertCount(1, self::mailsOf('account-closed'));
        $link = ['entry' => 'account', 'purpose' => 'email-change', 'new_email' => self::ADDRESS, 'accepted_at' => null, 'revoked_at' => null];
        match ($holder) {
            'staff'        => self::staff(self::ADDRESS, profiles: [Profile::Editorial]),
            'subscriber'   => self::sample(self::db(), 'newsletter_subscriber', ['email' => self::ADDRESS, 'status' => 'confirmed']),
            'customer'     => self::customerWith(self::ADDRESS, null),
            'registration' => self::registrationOf(self::ADDRESS, 'expired', generation: 2),
            'open link'    => self::sample(self::db(), 'invitation', $link + ['expires_at' => '2031-03-04 10:15:02']),
            'expired link' => self::sample(self::db(), 'invitation', $link + ['expires_at' => '2031-03-04 10:15:01']),
            'nobody'       => null,
        };

        foreach ([[null, null], ['2031-03-04 09:30:00', 'an administrator']] as [$lifted, $by]) {
            self::db()->insert('mail_suppression', ['id' => Uuid::v7()->toRfc4122(), 'address' => self::ADDRESS, 'reason' => 'hard_bounce', 'status_code' => '5.1.1', 'created_at' => '2031-03-04 09:00:00', 'lifted_at' => $lifted, 'lifted_by' => $by]);
        }
        $backup = $this->snapshot();
        self::assertSame(204, $this->act($id, null, 2)->getStatusCode());
        $this->assertBlocks($named, $id, 'the deletion');

        $this->restore($backup);
        self::assertSame($backup, $this->snapshot());
        $this->ledger->ids = [$id];
        self::assertSame(1, self::getContainer()->get(ReplayAccountErasures::class)('ledger'));
        $this->assertBlocks($named, $id, 'the replay');
    }

    /** 14 days after they began or were restored, also while the module is off; a second run changes nothing. */
    public function testTheDailyTaskEndsOnlyRegistrationsWhoseDaysAreOver(): void
    {
        $over = self::registrationOf('over@example.org', since: '2031-02-18 10:00:00');
        $young = self::registrationOf('young@example.org', since: '2031-02-18 10:00:01');
        $trashed = self::registrationOf('trash@example.org', 'trash', '2031-01-01 10:00:00', 2);
        // Asked again on the last day: the task waits for the end that the last mail prints, to the second.
        $live = self::registrationOf('live@example.org', since: '2031-02-18 10:00:00', generation: 2, expires: '2031-03-04 10:00:01');
        $dead = self::registrationOf('dead@example.org', since: '2031-02-18 10:00:00', generation: 2, expires: '2031-03-04 10:00:00');
        self::customerAreaOn(false);
        $task = self::getContainer()->get(ExpireRegistrationsTask::class);
        $task();
        $once = $this->snapshot();
        $task();
        self::assertSame($once, $this->snapshot());
        self::assertSame(['expired', 2, null, null, null], [self::registrationRow($over)['status'] ?? null, (int) (self::registrationRow($over)['generation'] ?? 0), ...$this->link($over)]);
        self::assertSame(['pending', 'trash', 'pending', 'expired'], array_map(static fn (string $id): mixed => self::registrationRow($id)['status'] ?? null, [$young, $trashed, $live, $dead]));
        $this->clock->advance(1);
        $task();
        self::assertSame('expired', self::registrationRow($live)['status'] ?? null);
    }

    /** Section 6.3: the action and the step-up of each route, and the columns "Customers off" and "Customer account off". */
    public function testPermissionStepUpAndModules(): void
    {
        $id = self::registrationOf(self::ADDRESS);
        $gone = self::registrationOf('gone@example.org', 'expired', generation: 2);

        self::customerAreaOn(false);
        self::assertSame(200, $this->client->request('GET', self::PATH)->getStatusCode(), 'Staff still see and delete them while the area is off.');
        self::assertSame([404, 404], [$this->act($id, 'trash', 1)->getStatusCode(), $this->act($id, 'restore', 1)->getStatusCode()]);
        self::assertSame(204, $this->act($gone, null, 2)->getStatusCode());
        self::getContainer()->get(ModuleStates::class)->save(ModuleRegistry::CUSTOMERS, false);
        self::assertSame([404, 404, 404, 404], [$this->client->request('GET', self::PATH)->getStatusCode(), $this->act($id, 'trash', 1)->getStatusCode(), $this->act($id, 'restore', 1)->getStatusCode(), $this->act($id, null, 1)->getStatusCode()]);
        self::getContainer()->get(ModuleStates::class)->save(ModuleRegistry::CUSTOMERS, true);
        self::customerAreaOn();

        // A restored session has to confirm the password first; reading needs none.
        $this->rememberedOnly();

        foreach (['trash', 'restore', null] as $action) {
            $refused = $this->act($id, $action, 1);
            self::assertSame([403, 'password_confirmation_required'], [$refused->getStatusCode(), $refused->toArray(false)['code']]);
        }
        self::assertSame(200, $this->client->request('GET', self::PATH)->getStatusCode());

        self::signInAs($this->client, self::staff('editor@example.org', profiles: [Profile::Editorial]));
        self::assertSame([403, 403, 403, 403], [$this->client->request('GET', self::PATH)->getStatusCode(), $this->act($id, 'trash', 1)->getStatusCode(), $this->act($id, 'restore', 1)->getStatusCode(), $this->act($id, null, 1)->getStatusCode()]);
        $visitor = self::createClient([], ['headers' => ['Accept' => 'application/json']]);
        self::assertSame(401, $visitor->request('GET', self::PATH)->getStatusCode());
    }

    public function testTheLogsNameIdsAndNeverAnAddressANameOrAToken(): void
    {
        $log = '';
        // The handler forgets its records with every request, so each one is followed by a collection.
        $collect = static function () use (&$log): void {
            $handler = self::getContainer()->get('monolog.handler.main');
            self::assertInstanceOf(TestHandler::class, $handler);
            $log .= implode("\n", array_map(static fn (LogRecord $record): string => $record->message . json_encode($record->context, \JSON_PARTIAL_OUTPUT_ON_ERROR), $handler->getRecords()));
        };
        self::customerRegister($this->client, self::ADDRESS, ['firstName' => 'Nora-canary']);
        $collect();
        $token = self::tokenOf(self::mailsOf('account-confirm')[0]);
        self::customerConfirm($this->client, str_repeat('z', 43));
        $collect();
        self::customerConfirm($this->client, $token);
        $collect();
        $this->act(self::registrationOf('second-canary@example.org'), 'trash', 1);
        $collect();

        foreach (['customer_registration_requested', 'customer_registration_confirmed', 'customer_registration_trashed'] as $event) {
            self::assertStringContainsString($event, $log);
        }

        foreach ([self::ADDRESS, 'second-canary', 'Nora-canary', $token, str_repeat('z', 43), self::NEW_CUSTOMER_PASSWORD] as $secret) {
            self::assertStringNotContainsString($secret, $log);
        }
    }

    /** @param array<mixed> $options */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new PersonKernel('test', true);
    }

    /** Days go by, and with them the session of the operator, who signs in again. */
    private function pass(int $days): void
    {
        $this->clock->advance($days * 86400);
        self::signInAs($this->client, $this->admin);
    }

    /** Leaves the session of the signed-in staff member as "stay signed in" restores it: without a fresh password. */
    private function rememberedOnly(): void
    {
        $session = $this->client->getKernelBrowser()->getSession() ?? throw new \LogicException('Staff are signed in first.');
        $token = unserialize((string) $session->get('_security_staff'));
        self::assertInstanceOf(TokenInterface::class, $token);
        $user = $token->getUser() ?? throw new \LogicException('The session holds the staff member.');
        $session->set('_security_staff', serialize(new RememberMeToken($user, 'staff')));
        $session->save();
    }

    /** @param 'trash'|'restore'|null $action null deletes */
    private function act(string $id, ?string $action, int $version): ResponseInterface
    {
        $options = $this->options(json_encode(['version' => $version], \JSON_THROW_ON_ERROR));

        return null === $action ? $this->client->request('DELETE', self::PATH . '/' . $id, $options) : $this->client->request('POST', self::PATH . '/' . $id . '/' . $action, $options);
    }

    /** @return array{headers: array<string, string>, body: string} */
    private function options(string $body): array
    {
        return ['headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'application/json'], 'body' => $body];
    }

    /** @return list<mixed> */
    private function link(string $id): array
    {
        $row = self::registrationRow($id) ?? [];

        return [$row['pending_email'] ?? null, $row['token_hash'] ?? null, $row['expires_at'] ?? null];
    }

    /** @return array<string, list<array<string, mixed>>> */
    private function snapshot(): array
    {
        $rows = [];

        foreach (['customer_registration', 'mail_intent', 'reset_mail_record', 'mail_suppression'] as $table) {
            $rows[$table] = self::db()->fetchAllAssociative('SELECT * FROM ' . $table . ' ORDER BY 1');
        }

        return $rows;
    }

    /** @param array<string, list<array<string, mixed>>> $rows */
    private function restore(array $rows): void
    {
        foreach ($rows as $table => $stored) {
            self::db()->executeStatement('DELETE FROM ' . $table);

            foreach ($stored as $row) {
                self::db()->insert($table, $row);
            }
        }
        self::getContainer()->get(\Doctrine\ORM\EntityManagerInterface::class)->clear();
    }

    private function assertBlocks(bool $named, string $deleted, string $after): void
    {
        self::assertNull(self::registrationRow($deleted), $after);
        self::assertSame([], self::db()->fetchFirstColumn('SELECT address FROM mail_intent WHERE address = ?', [self::ADDRESS]), $after . ': no mail names the address.');
        $blocks = self::db()->fetchAllNumeric('SELECT address, lifted_at, lifted_by FROM mail_suppression ORDER BY CASE WHEN lifted_at IS NULL THEN 0 ELSE 1 END');

        if ($named) {
            self::assertSame([[self::ADDRESS, null, null], [self::ADDRESS, '2031-03-04 09:30:00', 'an administrator']], $blocks, $after);

            return;
        }
        self::assertCount(1, $blocks, $after . ': the history of a lifted block goes with the name.');
        self::assertMatchesRegularExpression('~^anonymized:[0-9a-f]{64}$~D', (string) $blocks[0][0], $after);
        self::assertNull($blocks[0][1], $after . ': the block goes on working.');
    }

    private function assertNoTrace(): void
    {
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM customer_registration'));
        self::assertSame(0, (int) self::db()->fetchOne("SELECT COUNT(*) FROM reset_mail_record WHERE entry = 'signup'"));
        $rest = json_encode($this->snapshot(), \JSON_THROW_ON_ERROR);

        foreach ([self::ADDRESS, 'Nora'] as $canary) {
            self::assertStringNotContainsString($canary, $rest);
        }
    }
}
