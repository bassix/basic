<?php

declare(strict_types=1);

namespace App\Tests\Functional\CustomerAccount;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\CustomerAccount\Infrastructure\Scheduler\ExpireRegistrationsTask;
use App\Core\Identity\Application\AccountErasureLedger;
use App\Core\Identity\Application\LinkTokens;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Identity\Application\ReplayAccountErasures;
use App\Core\Identity\Domain\LinkPurpose;
use App\Core\Identity\Infrastructure\Retention\FilesystemAccountErasureLedger;
use App\Core\Mail\Application\SendMailIntent;
use App\Core\Mail\Infrastructure\Messenger\SendMailIntentHandler;
use App\Core\Mail\Infrastructure\Scheduler\ScheduledMailContentErasures;
use App\Core\Shared\Application\Clock;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\AccountErasureRecorder;
use App\Tests\Support\AllTables;
use App\Tests\Support\CustomerAccounts;
use App\Tests\Support\CustomerRegistrations;
use App\Tests\Support\LeakedPasswordStub;
use App\Tests\Support\MutableClock;
use App\Tests\Support\PersonKernel;
use App\Tests\Support\RecordingTransport;
use App\Tests\Support\SpyPasswordHasher;
use App\Tests\Support\StaffAccounts;
use App\Tests\Support\SwitchableTransportFactory;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Component\Uid\Uuid;

/**
 * The link of a registration (#2512; plan 31, R-31-06, R-31-33, R-31-36 to R-31-38, R-31-50 to R-31-52, R-31-98;
 * AK-31-02 and the redeemed half of AK-31-29). Every dead link is tried twice: found dead by the first look, and killed
 * between the first look and the locks.
 */
#[Group('critical')]
final class RegistrationRedemptionTest extends ApiTestCase
{
    use AllTables;
    use CustomerAccounts;
    use CustomerRegistrations;
    use StaffAccounts;

    private const string ADDRESS = 'canary-51d2@example.org';

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    private Client $client;

    private MutableClock $clock;

    private SpyPasswordHasher $hasher;

    private AccountErasureRecorder $ledger;

    #[\Override]
    protected function setUp(): void
    {
        $this->client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $this->client->disableReboot();
        $this->clock = new MutableClock();
        $this->hasher = new SpyPasswordHasher();
        $this->ledger = new AccountErasureRecorder();
        self::getContainer()->set(Clock::class, $this->clock);
        self::getContainer()->set(PasswordHasher::class, $this->hasher);
        self::getContainer()->set(AccountErasureLedger::class, $this->ledger);
        self::getContainer()->get(SettingsSeeder::class)->seed();
        self::customerAreaOn();
        self::registrationMode('open');
        LeakedPasswordStub::reset();
    }

    #[\Override]
    protected function tearDown(): void
    {
        LeakedPasswordStub::reset();
        parent::tearDown();
    }

    /** R-31-52, R-31-98: customer, account, no registration, no trace of its mails, an entry in the ledger. */
    public function testARedeemedLinkCreatesTheCustomerAndTheAccountAndLeavesNothingElse(): void
    {
        self::getContainer()->get(SwitchableTransportFactory::class)->use(new RecordingTransport());
        $token = $this->registered(['firstName' => 'Rita', 'lastName' => 'Registrant', 'locale' => 'fr']);
        $registration = (string) self::db()->fetchOne('SELECT id FROM customer_registration');
        $mail = self::mailsOf('account-confirm')[0];
        (self::getContainer()->get(SendMailIntentHandler::class))(new SendMailIntent($mail->id));
        self::assertNotSame([], $this->traces(self::ADDRESS, ['customer_person']), 'Before the redemption the address is in the registration and in its mail.');

        $check = self::customerConfirmCheck($this->client, $token);
        self::assertSame([200, '{"firstName":"Rita","lastName":"Registrant","locale":"fr"}', 0], [$check->getStatusCode(), $check->getContent(), (int) self::db()->fetchOne('SELECT COUNT(*) FROM customer')], 'The check changes nothing.');
        self::assertStringContainsString('no-store', $check->getHeaders()['cache-control'][0]);
        $response = self::customerConfirm($this->client, $token);
        self::assertSame([204, ''], [$response->getStatusCode(), $response->getContent()]);
        self::assertStringContainsString('no-store', $response->getHeaders()['cache-control'][0]);
        self::assertArrayNotHasKey('set-cookie', $response->getHeaders(), 'A link signs nobody in.');

        $customer = (array) self::db()->fetchAssociative('SELECT * FROM customer');
        $person = (array) self::db()->fetchAssociative('SELECT * FROM customer_person');
        self::assertSame(
            ['person', null, null, 'customer', null, 'active', 1, $person['id']],
            [$customer['kind'], $customer['company_name'], $customer['vat_id'], $customer['source'], $customer['shared_at'], $customer['status'], (int) $customer['revision'], $customer['main_person_id']],
        );
        self::assertSame(
            [$customer['id'], self::ADDRESS, 'Rita', 'Registrant', 'fr', 'customer', null, '2031-03-04 10:00:00'],
            [$person['customer_id'], $person['email'], $person['first_name'], $person['last_name'], $person['locale'], $person['profile_source'], $person['shared_at'], $person['verified_at']],
        );
        self::assertNotSame($customer['id'], $person['id'], 'R-31-118');
        $account = (array) self::db()->fetchAssociative('SELECT * FROM customer_account');
        self::assertSame([$person['id'], 'hash-of:' . self::NEW_CUSTOMER_PASSWORD, 'active', '2031-03-04 10:00:00'], [$account['person_id'], $account['password_hash'], $account['status'], $account['confirmed_at']]);
        self::assertSame([$registration], $this->ledger->recorded);
        self::assertSame([], $this->traces(self::ADDRESS, ['customer_person']), 'The address stands in the row of the person only (AK-31-29).');
        self::assertSame(['mail_intent'], $this->traces($registration, []), 'The anonymous rest of the mail keeps the id for a replay, as the mails of an erased account do.');

        self::assertSame(410, self::customerConfirm($this->client, $token)->getStatusCode(), 'A link works once.');
        self::assertSame(200, self::customerSignIn($this->client, self::ADDRESS, self::NEW_CUSTOMER_PASSWORD)->getStatusCode());
        self::assertSame('Rita Registrant', $this->client->request('GET', '/api/customer/session')->toArray()['displayName']);
    }

    /** R-31-06, R-31-52, AK-31-02: a guest is untouched until the redemption, which then changes the proof alone. */
    public function testAGuestIsUntouchedUntilTheRedemptionAndThenOnlyProven(): void
    {
        $guest = self::customerWith(self::ADDRESS, null, firstName: 'Stafftyped', lastName: 'Hidden');
        self::db()->executeStatement("UPDATE customer_person SET profile_source = 'staff' WHERE id = ?", [$guest['person']]);
        self::db()->executeStatement("UPDATE customer SET source = 'staff' WHERE id = ?", [$guest['customer']]);
        $rows = static fn (): array => [(array) self::db()->fetchAssociative('SELECT * FROM customer_person'), (array) self::db()->fetchAssociative('SELECT * FROM customer')];
        $before = $rows();
        $token = $this->registered(['firstName' => 'Rita', 'locale' => 'fr']);
        self::assertSame($before, $rows(), 'Byte for byte.');

        self::assertSame(204, self::customerConfirm($this->client, $token)->getStatusCode());
        self::assertEquals([['verified_at' => '2031-03-04 10:00:00', 'updated_at' => '2031-03-04 10:00:00'] + $before[0], ['updated_at' => '2031-03-04 10:00:00', 'revision' => 2] + $before[1]], $rows());
        // Conversion after redemption must still keep the staff name and company hidden.
        self::db()->executeStatement("UPDATE customer SET kind = 'company', company_name = 'Typed Ltd', source = 'staff' WHERE id = ?", [$guest['customer']]);
        self::customerSignIn($this->client, self::ADDRESS, self::NEW_CUSTOMER_PASSWORD);
        $me = $this->client->request('GET', '/api/customer/me')->getContent();

        foreach (['Stafftyped', 'Hidden', 'Typed Ltd', 'company"'] as $hidden) {
            self::assertStringNotContainsString($hidden, $me, 'What staff typed stays hidden from the holder (R-31-70).');
        }
    }

    public function testTheNameOfTheRegistrationFillsAGuestOfWhomOnlyTheAddressIsKnown(): void
    {
        $guest = self::customerWith(self::ADDRESS, null, firstName: null, lastName: null);
        self::db()->executeStatement("UPDATE customer_person SET profile_source = 'staff' WHERE id = ?", [$guest['person']]);
        $token = $this->registered(['firstName' => 'Rita', 'lastName' => 'Registrant', 'locale' => 'fr']);
        self::assertSame(204, self::customerConfirm($this->client, $token)->getStatusCode());
        self::assertSame([$guest['person'], 'Rita', 'Registrant', 'en', 'customer', 2], array_values(array_map(static fn (mixed $value): mixed => is_numeric($value) ? (int) $value : $value, (array) self::db()->fetchAssociative('SELECT p.id, first_name, last_name, locale, profile_source, revision FROM customer_person p JOIN customer c ON c.id = p.customer_id'))));
    }

    /**
     * Anybody can type an address with a name of their choice, and the holder a minute later gets no mail of their own.
     * So who proves the mailbox decides who they are; the check shows what stands there.
     */
    public function testWhoProvesTheMailboxDecidesTheNameAndTheLanguage(): void
    {
        $token = $this->registered(['firstName' => 'Evil', 'lastName' => 'Clown', 'locale' => 'pl']);
        $this->clock->advance(60);
        self::assertSame(202, self::customerRegister($this->client, self::ADDRESS, ['firstName' => 'Vera', 'locale' => 'de'], '198.51.100.8')->getStatusCode());
        $check = self::customerConfirmCheck($this->client, $token);
        self::assertSame([200, '{"firstName":"Evil","lastName":"Clown","locale":"pl"}'], [$check->getStatusCode(), $check->getContent()], 'A request inside the window changes nothing.');

        self::assertSame(204, self::customerConfirm($this->client, $token, details: ['firstName' => ' Vera ', 'lastName' => null, 'locale' => 'de'])->getStatusCode());
        self::assertSame(['Vera', null, 'de'], array_values((array) self::db()->fetchAssociative('SELECT first_name, last_name, locale FROM customer_person')));
        self::assertSame([], [...$this->traces('Evil', []), ...$this->traces('Clown', [])], 'The name of the stranger is nowhere.');
    }

    public function testWhatTheHolderLeavesOutStaysAsStored(): void
    {
        $token = $this->registered(['firstName' => 'Rita', 'lastName' => 'Registrant', 'locale' => 'fr']);
        self::assertSame(204, self::customerConfirm($this->client, $token, details: ['lastName' => 'Real'])->getStatusCode());
        self::assertSame(['Rita', 'Real', 'fr'], array_values((array) self::db()->fetchAssociative('SELECT first_name, last_name, locale FROM customer_person')));
    }

    public function testRefusedDetailsChangeNothingAndLeaveTheLinkUsable(): void
    {
        $token = $this->registered();
        $before = $this->everything();
        $refused = self::customerConfirm($this->client, $token, details: ['firstName' => str_repeat('x', 101), 'lastName' => "a\u{202E}b", 'locale' => null]);
        self::assertSame([422, [['field' => 'firstName', 'code' => 'too_long'], ['field' => 'lastName', 'code' => 'control'], ['field' => 'locale', 'code' => 'invalid']]], [$refused->getStatusCode(), $refused->toArray(false)['violations']]);
        self::assertSame([$before, 0], [$this->everything(), $this->hasher->hashed]);
        $check = self::registrationPost($this->client, '/api/customer/confirm/check', 'confirm', ['token' => $token, 'firstName' => 'Vera']);
        self::assertSame('invalid_request', $check->toArray(false)['code'], 'The check takes the token alone.');
        self::assertSame(204, self::customerConfirm($this->client, $token)->getStatusCode());
    }

    /** @return iterable<string, array{string}> what happens to the link, as SQL or as a step of its own */
    public static function deadLinks(): iterable
    {
        yield 'the mode changed to invitation' => ['mode:invitation'];

        yield 'the mode changed to off' => ['mode:off'];

        yield 'the link expired' => ['expire'];

        yield 'a newer generation replaced it' => ['newer'];

        yield 'an open invitation for the address' => ['account:invited'];

        yield 'an account of the address' => ['account:active'];

        yield 'a deactivated account of the address' => ['account:deactivated'];

        yield 'the guest was moved to the trash' => ['guest-trash'];

        yield 'staff moved the registration to the trash' => ["UPDATE customer_registration SET status = 'trash', pending_email = NULL, token_hash = NULL, expires_at = NULL, generation = generation + 1"];

        yield 'staff restored the registration, without a link' => ['UPDATE customer_registration SET token_hash = NULL, expires_at = NULL, generation = generation + 2'];

        yield 'the task ended the registration' => ["UPDATE customer_registration SET status = 'expired', pending_email = NULL, token_hash = NULL, expires_at = NULL, generation = generation + 1"];

        yield 'the registration was deleted' => ['DELETE FROM customer_registration'];
    }

    /** R-31-38, R-31-50, R-31-51, AK-31-02: the neutral 410, and nothing changed. */
    #[DataProvider('deadLinks')]
    public function testADeadLinkIsNeutralAndChangesNothing(string $change): void
    {
        $token = $this->registered();
        $this->kill($change);
        $before = $this->everything();

        foreach ([self::customerConfirmCheck($this->client, $token), self::customerConfirm($this->client, $token)] as $response) {
            $this->assertNeutral($response);
        }
        self::assertSame($before, $this->everything());
        self::assertSame([[], 0], [$this->ledger->recorded, $this->hasher->hashed], 'A dead link costs no hash.');
    }

    /** The same while the password is hashed: what counts is read again under the locks. */
    #[DataProvider('deadLinks')]
    public function testALinkThatDiesDuringTheRedemptionIsRefusedUnderTheLocks(string $change): void
    {
        $token = $this->registered();
        $before = null;
        $this->hasher->onHash = function () use ($change, &$before): void {
            $this->hasher->onHash = null;
            $this->kill($change);
            $before = $this->everything();
        };
        $this->assertNeutral(self::customerConfirm($this->client, $token));
        self::assertNotNull($before);
        self::assertSame($before, $this->everything());
        self::assertSame([], $this->ledger->recorded);
    }

    public function testALinkOfTheStaffAreaAndAnUnknownOneAreNothingHere(): void
    {
        $this->registered();
        $tokens = self::getContainer()->get(LinkTokens::class);
        $issued = $tokens->issue(LinkPurpose::Confirm, $this->clock->now());
        $user = self::staff('pending@example.org', 'pending');
        self::db()->insert('invitation', ['id' => Uuid::v7()->toRfc4122(), 'user_id' => $user, 'purpose' => 'confirm', 'entry' => 'account', 'token_hash' => $issued->hash, 'expires_at' => '2031-03-06 10:00:00', 'security_version' => 1, 'created_at' => '2031-03-04 10:00:00']);
        $before = $this->everything();

        foreach ([$issued->raw, str_repeat('a', 43), 'short', ''] as $token) {
            $this->assertNeutral(self::customerConfirm($this->client, $token));
        }
        self::assertSame($before, $this->everything());
    }

    public function testARefusedPasswordAndAWrongFormLeaveTheLinkUsable(): void
    {
        $token = $this->registered();

        foreach ([['short', 'too_short'], [str_repeat('x', 129), 'too_long'], [null, 'required']] as [$password, $code]) {
            $refused = self::customerConfirm($this->client, $token, $password);
            self::assertSame([422, $code], [$refused->getStatusCode(), $refused->toArray(false)['violations'][0]['code']]);
        }
        // R-31-33: the token of another purpose, and the redemption of the staff area.
        $foreign = self::registrationPost($this->client, '/api/customer/confirm', 'register', ['token' => $token, 'password' => self::NEW_CUSTOMER_PASSWORD]);
        self::assertSame([422, 'token_invalid'], [$foreign->getStatusCode(), $foreign->toArray(false)['code']]);
        $member = self::registrationPost($this->client, '/api/customer/confirm/check', 'confirm', ['token' => $token, 'password' => self::NEW_CUSTOMER_PASSWORD]);
        self::assertSame('invalid_request', $member->toArray(false)['code'], 'The check takes no password.');
        // The page the mail links to asks today's area until the switch (#2515): neutral, and nothing is used up.
        self::assertSame(410, self::registrationPost($this->client, '/api/account/confirm/check', 'confirm', ['token' => $token])->getStatusCode());
        self::assertSame(410, self::registrationPost($this->client, '/api/account/confirm', 'confirm', ['token' => $token, 'password' => self::NEW_CUSTOMER_PASSWORD])->getStatusCode());
        self::assertSame([0, 1], [(int) self::db()->fetchOne('SELECT COUNT(*) FROM customer'), (int) self::db()->fetchOne('SELECT COUNT(*) FROM customer_registration')]);
        self::assertSame(204, self::customerConfirm($this->client, $token)->getStatusCode());
    }

    /** L-CHECK and L-REDEEM: 60 and 10 an hour per client, and a check spends no redemption. */
    public function testChecksAndRedemptionsHaveWindowsOfTheirOwn(): void
    {
        $token = $this->registered();

        for ($i = 0; $i < 60; ++$i) {
            self::assertSame(200, self::customerConfirmCheck($this->client, $token)->getStatusCode());
        }
        self::assertSame(429, self::customerConfirmCheck($this->client, $token)->getStatusCode());

        for ($i = 0; $i < 10; ++$i) {
            self::assertSame(410, self::customerConfirm($this->client, str_repeat('b', 43))->getStatusCode());
        }
        $spent = self::customerConfirm($this->client, $token);
        self::assertSame([429, '3600'], [$spent->getStatusCode(), $spent->getHeaders(false)['retry-after'][0]]);
        self::assertSame(204, self::customerConfirm($this->client, $token, from: '198.51.100.99')->getStatusCode(), 'Another client is not concerned.');
    }

    public function testALedgerThatCannotBeWrittenRedeemsNothing(): void
    {
        $token = $this->registered();
        $before = $this->everything();
        $this->ledger->fail = true;
        $response = self::customerConfirm($this->client, $token);
        self::assertSame([503, 'store_unavailable'], [$response->getStatusCode(), $response->toArray(false)['code']]);
        self::assertSame($before, $this->everything(), 'Customer, account and registration are rolled back together.');
        $this->ledger->fail = false;
        self::assertSame(204, self::customerConfirm($this->client, $token)->getStatusCode());
    }

    /**
     * A backup holds the lease of the mail volume. The write transaction is open while the ledger waits for it, so this
     * route waits three seconds and not the half minute of staff work.
     */
    public function testABackupOfTheMailVolumeDelaysTheVisitorForSecondsAndLeavesTheLink(): void
    {
        $token = $this->registered();
        $registration = (string) self::db()->fetchOne('SELECT id FROM customer_registration');
        $folder = realpath(sys_get_temp_dir()) . '/registration-lease-' . bin2hex(random_bytes(6));
        mkdir($folder, 0700);
        $journal = $this->ledger->journal = new FilesystemAccountErasureLedger($folder);
        $lease = fopen($folder . '/.snapshot.lock', 'c');
        self::assertIsResource($lease);

        try {
            self::assertTrue(flock($lease, \LOCK_EX));
            $before = $this->everything();
            $start = microtime(true);
            $response = self::customerConfirm($this->client, $token);
            self::assertSame([503, 'store_unavailable'], [$response->getStatusCode(), $response->toArray(false)['code']]);
            self::assertSame(['60'], $response->getHeaders(false)['retry-after'] ?? null, 'The refusal of the lease, not of the folder.');
            self::assertLessThan(15, microtime(true) - $start);
            self::assertSame($before, $this->everything(), 'Nothing is written.');
            self::assertFileDoesNotExist($folder . '/account-erasures.jsonl');

            flock($lease, \LOCK_UN);
            self::assertSame(204, self::customerConfirm($this->client, $token)->getStatusCode(), 'The link still redeems.');
            self::assertSame([$registration], $journal->idsFrom($folder . '/account-erasures.jsonl'));
        } finally {
            fclose($lease);
            array_map(unlink(...), array_filter([$folder . '/.snapshot.lock', $folder . '/account-erasures.jsonl'], is_file(...)));
            rmdir($folder);
        }
    }

    /** Deleting the file of the mail needs the same lease, so the visitor leaves it to the job of every minute. */
    public function testTheVisitorDoesNotWaitForTheFileOfTheMail(): void
    {
        $token = $this->registered();
        $id = self::mailsOf('account-confirm')[0]->id;
        self::assertSame(204, self::customerConfirm($this->client, $token)->getStatusCode());
        self::assertSame([$id], self::db()->fetchFirstColumn('SELECT id FROM mail_content_erasure'));
        self::getContainer()->get(ScheduledMailContentErasures::class)();
        self::assertSame([], self::db()->fetchFirstColumn('SELECT id FROM mail_content_erasure'));
    }

    /** Asked again on the last day: the link works to the end that its mail prints, although the 14 days are over. */
    public function testALinkOfTheLastDayWorksUntilItsOwnEnd(): void
    {
        $this->registered();
        $this->clock->advance(27 * 43200);
        self::assertSame(202, self::customerRegister($this->client, self::ADDRESS)->getStatusCode());
        $token = self::tokenOf(self::mailsOf('account-confirm')[1]);
        $this->clock->advance(2 * 86400 - 1);
        self::getContainer()->get(ExpireRegistrationsTask::class)();
        self::assertSame(200, self::customerConfirmCheck($this->client, $token)->getStatusCode());
        self::assertSame(204, self::customerConfirm($this->client, $token)->getStatusCode());
    }

    /** R-31-98: a backup from before the redemption is restored, and the ledger is replayed. */
    public function testAReplayDoesNotBringARedeemedRegistrationBack(): void
    {
        $this->registered();
        $registration = (string) self::db()->fetchOne('SELECT id FROM customer_registration');
        $this->ledger->ids = [$registration];
        self::getContainer()->get(ReplayAccountErasures::class)('ledger');
        self::assertSame([], $this->traces(self::ADDRESS, []), 'No registration row and no mail record.');
        self::assertSame([], $this->ledger->recorded, 'The replay writes no second entry.');
    }

    /** @param array<mixed> $options */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new PersonKernel('test', true);
    }

    /**
     * Registers the address and gives the token of the mail.
     *
     * @param array<string, mixed> $body
     */
    private function registered(array $body = []): string
    {
        self::assertSame(202, self::customerRegister($this->client, self::ADDRESS, $body)->getStatusCode());

        return self::tokenOf(self::mailsOf('account-confirm')[0]);
    }

    private function kill(string $change): void
    {
        match (true) {
            str_starts_with($change, 'mode:')    => self::registrationMode(substr($change, 5)),
            str_starts_with($change, 'account:') => $this->invite(substr($change, 8)),
            'expire' === $change                 => $this->clock->advance(172800),
            'guest-trash' === $change            => self::customerWith(self::ADDRESS, null, 'trash'),
            'newer' === $change                  => $this->askAgain(),
            default                              => self::db()->executeStatement($change),
        };
        $this->hasher->hashed = 0;
    }

    private function askAgain(): void
    {
        $this->clock->advance(901);
        self::customerRegister($this->client, self::ADDRESS, from: '198.51.100.77');
        self::assertSame(2, (int) self::db()->fetchOne('SELECT generation FROM customer_registration'));
    }

    /** An account of the address; an invited one with the open link of its invitation. */
    private function invite(string $status): void
    {
        $status = \in_array($status, ['invited', 'active', 'deactivated'], true) ? $status : throw new \LogicException($status);
        $account = self::customerWith(self::ADDRESS, $status)['account'];

        if ('invited' === $status) {
            self::db()->insert('invitation', ['id' => Uuid::v7()->toRfc4122(), 'user_id' => $account, 'purpose' => 'invite', 'entry' => 'account', 'token_hash' => str_repeat('e', 64), 'expires_at' => '2031-03-06 10:00:00', 'security_version' => 1, 'created_at' => '2031-03-04 10:00:00']);
        }
    }

    private function assertNeutral(\Symfony\Contracts\HttpClient\ResponseInterface $response): void
    {
        $problem = $response->toArray(false);
        self::assertSame([410, 'link_invalid'], [$response->getStatusCode(), $problem['code']]);
        self::assertStringNotContainsString(self::ADDRESS, $response->getContent(false));
        self::assertArrayNotHasKey('violations', $problem);
    }

    /** @return array<string, list<array<string, mixed>>> every row a redemption could touch */
    private function everything(): array
    {
        $rows = [];

        foreach (['customer', 'customer_person', 'customer_contact', 'customer_account', 'customer_registration', 'customer_session', 'mail_intent', 'reset_mail_record', 'invitation', 'app_user'] as $table) {
            $rows[$table] = self::db()->fetchAllAssociative('SELECT * FROM ' . $table . ' ORDER BY 1');
        }

        return $rows;
    }

    /**
     * @param list<string> $except
     *
     * @return list<string> the tables that hold this text in any column
     */
    private function traces(string $text, array $except): array
    {
        $found = [];

        foreach (array_diff(self::allTables(self::db()), $except) as $table) {
            foreach (self::db()->iterateAssociative('SELECT * FROM ' . self::db()->quoteSingleIdentifier($table)) as $row) {
                foreach ($row as $value) {
                    $value = \is_resource($value) ? (string) stream_get_contents($value) : (string) $value;

                    if (str_contains($value, $text) || str_contains($value, base64_encode($text))) {
                        $found[$table] = $table;
                    }
                }
            }
        }

        return array_values($found);
    }
}
