<?php

declare(strict_types=1);

namespace App\Tests\Functional\CustomerAccount;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Identity\Application\LinkTokens;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Identity\Application\RegistrationBudgets;
use App\Core\Identity\Domain\LinkPurpose;
use App\Core\Identity\Domain\Profile;
use App\Core\Mail\Application\SendMailIntent;
use App\Core\Mail\Infrastructure\Messenger\SendMailIntentHandler;
use App\Core\Mail\Infrastructure\Mime\MailMessageBuilder;
use App\Core\Shared\Application\Clock;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\ContentQueryCounter;
use App\Tests\Support\CustomerAccounts;
use App\Tests\Support\CustomerRegistrations;
use App\Tests\Support\MutableClock;
use App\Tests\Support\PersonQueryKernel;
use App\Tests\Support\RecordingTransport;
use App\Tests\Support\SpyPasswordHasher;
use App\Tests\Support\StaffAccounts;
use App\Tests\Support\StreamContents;
use App\Tests\Support\SwitchableTransportFactory;
use Doctrine\ORM\EntityManagerInterface;
use Monolog\Handler\TestHandler;
use Monolog\LogRecord;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Component\Uid\Uuid;

/**
 * Somebody asks for a customer account (#2512; plan 31, 8.1, R-31-06, R-31-08, R-31-36, R-31-53 to R-31-55, R-31-95,
 * R-31-96, AK-31-12, AK-31-28): the ordered decision table, and that no answer, header, counter or amount of work
 * tells the states of an address apart.
 */
#[Group('critical')]
final class SelfRegistrationTest extends ApiTestCase
{
    use CustomerAccounts;
    use CustomerRegistrations;
    use StaffAccounts;

    private const string ADDRESS = 'canary-7f3a@example.org';

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    private Client $client;

    private MutableClock $clock;

    private SpyPasswordHasher $hasher;

    #[\Override]
    protected function setUp(): void
    {
        $this->client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $this->client->disableReboot();
        $this->clock = new MutableClock();
        $this->hasher = new SpyPasswordHasher();
        self::getContainer()->set(Clock::class, $this->clock);
        self::getContainer()->set(PasswordHasher::class, $this->hasher);
        self::getContainer()->get(SettingsSeeder::class)->seed();
        self::customerAreaOn();
        self::registrationMode('open');
    }

    /** @return iterable<string, array{string, string, ?string}> the state, its row of the decision table and the mail */
    public static function states(): iterable
    {
        yield 'unknown' => ['unknown', 'D7', 'account-confirm'];

        yield 'used by staff only' => ['staff', 'D7', 'account-confirm'];

        yield 'a customer of today in app_user' => ['today', 'D3', 'account-exists'];

        yield 'a deactivated customer of today' => ['disabled-today', 'D2', 'account-closed'];

        yield 'mails to the address are blocked' => ['suppressed', 'D7', 'account-confirm'];

        yield 'guest' => ['guest', 'D7', 'account-confirm'];

        yield 'pending' => ['pending', 'D4', 'account-confirm'];

        yield 'pending beside a trashed and an expired one' => ['pending+trash+expired', 'D4', 'account-confirm'];

        yield 'restored, without a link' => ['restored', 'D4', 'account-confirm'];

        yield 'expired' => ['expired', 'D6', 'account-confirm'];

        yield 'pending beyond its days, before the task ran' => ['overdue', 'D6', 'account-confirm'];

        yield 'trashed by staff' => ['trash', 'D5', 'account-closed'];

        yield 'trashed by staff beside a newer expired one' => ['trash+expired', 'D5', 'account-closed'];

        yield 'invited' => ['invited', 'D3i', 'account-invitation'];

        yield 'the only company contact' => ['company', 'D3o', 'account-closed'];

        yield 'guest beside a colleague with an account' => ['beside', 'D3o', 'account-closed'];

        yield 'guest beside a younger colleague' => ['beside-first', 'D3o', 'account-closed'];

        yield 'guest beside a colleague, and a pending registration' => ['beside+pending', 'D3o', 'account-closed'];

        yield 'invited beside a colleague' => ['beside-invited', 'D3o', 'account-closed'];

        yield 'active beside a colleague' => ['beside-active', 'D3', 'account-exists'];

        yield 'only a contact detail of a customer' => ['contact', 'D7', 'account-confirm'];

        yield 'active' => ['active', 'D3', 'account-exists'];

        yield 'active beside a pending registration' => ['active+pending', 'D3', 'account-exists'];

        yield 'deactivated' => ['deactivated', 'D2', 'account-closed'];

        yield 'an account in a state this version does not know' => ['unknown-state', 'D2', 'account-closed'];

        yield 'guest in the trash' => ['guest-trash', 'D1', 'account-closed'];

        yield 'customer with an account in the trash' => ['active-trash', 'D1', 'account-closed'];

        yield 'guest in the trash beside a pending registration' => ['guest-trash+pending', 'D1', 'account-closed'];
    }

    /** AK-31-12: every row of the table against an unknown address, in answer, counters, work and side effects. */
    #[DataProvider('states')]
    public function testEveryStateOfAnAddressGetsTheSameAnswerForTheSameWork(string $state, string $row, string $mail): void
    {
        $this->given($state);
        $registrations = $this->registrations();
        $people = $this->people();
        [$answer, $windows, $statements] = $this->observed(self::ADDRESS);

        // The mail, and nothing else beside the registration.
        self::assertSame([$mail], self::db()->fetchFirstColumn('SELECT occasion FROM mail_intent'), $row);
        self::assertSame([self::ADDRESS, 'customer'], array_values((array) self::db()->fetchAssociative('SELECT address, role FROM mail_intent')));
        self::assertSame($people, $this->people(), 'No customer and no account is created or changed (R-31-06).');
        self::assertSame([0, []], [$this->hasher->hashed, $this->hasher->verified], 'No password work.');
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM customer_session'));

        if ('account-confirm' !== $mail) {
            self::assertSame($registrations, $this->registrations(), 'Nothing is stored.');
        }

        // The same request for an address nobody knows, in a system without any state.
        $this->forget();
        [$reference, $referenceWindows, $referenceStatements] = $this->observed(self::ADDRESS);
        self::assertSame($reference, $answer, 'Status, headers and body.');
        self::assertSame(202, $answer['status']);
        self::assertSame('', $answer['body']);
        self::assertSame($referenceWindows, $windows, 'The same windows with the same counters (R-31-54).');
        self::assertSame($this->kinds($referenceStatements), $this->kinds($statements), 'The same number of statements of every kind.');
        self::assertSame(
            [
                'SELECT p.id, p.customer_id, c.status, c.kind, (SELECT COUNT(*) FROM customer_person o WHERE o.customer_id = p.customer_id) AS persons, a.id AS account_id, a.status AS account_status'
                . ' FROM customer_person p JOIN customer c ON c.id = p.customer_id LEFT JOIN customer_account a ON a.person_id = p.id WHERE p.email = ?',
                // An invited person gets a new link; right before it is stored the account and the trash are asked again.
                ...('D3i' === $row ? ["SELECT a.security_version FROM customer_account a JOIN customer_person p ON p.id = a.person_id JOIN customer c ON c.id = p.customer_id WHERE a.id = ? AND a.status = 'invited' AND c.status = 'active' AND c.kind = 'person' AND NOT EXISTS (SELECT 1 FROM customer_person o WHERE o.customer_id = c.id AND o.id <> p.id)"] : []),
            ],
            $this->naming('customer', $statements),
            'One statement names the customer: the ids, the status and whether there are other persons (R-31-08).',
        );
        self::assertSame([], $this->naming('customer_contact', $statements), 'A contact detail is never looked at (R-31-125).');
        self::assertSame(['SELECT id, status FROM app_user WHERE email = ? AND CONCAT(\'\', profiles) LIKE \'%"ROLE_CUSTOMER"%\''], $this->naming('app_user', $statements), 'Only customer profiles can affect registration (R-31-55).');
    }

    public function testIdentityNoticeUsesTheExistingSignInAndErasureOwner(): void
    {
        $owner = self::staff(self::ADDRESS, profiles: [Profile::Customer]);
        self::assertSame(202, self::customerRegister($this->client, self::ADDRESS, ['locale' => 'fr'])->getStatusCode());
        self::assertSame([], $this->registrations());
        $notice = self::mailsOf('account-exists')[0];
        $text = $this->rendered($notice->id);
        self::assertStringContainsString('/fr/compte/connexion', $text);
        self::assertStringNotContainsString('token=', $text);
        self::assertNull($notice->accountOwnerId);
        self::assertSame([$owner, 'admin'], array_values((array) self::db()->fetchAssociative('SELECT user_id, entry FROM reset_mail_record WHERE id = ?', [$notice->recordId])));
    }

    public function testAnIdentityCustomerInvalidatesAnOutstandingRegistration(): void
    {
        self::customerRegister($this->client, self::ADDRESS);
        $token = self::tokenOf(self::mailsOf('account-confirm')[0]);
        self::assertSame(200, self::customerConfirmCheck($this->client, $token)->getStatusCode());
        self::staff(self::ADDRESS, profiles: [Profile::Customer]);
        self::assertSame(410, self::customerConfirmCheck($this->client, $token)->getStatusCode());
        self::assertSame(410, self::customerConfirm($this->client, $token)->getStatusCode());
    }

    /** The rows of the table that go on with a registration: which one, and what stays. */
    public function testOneRegistrationGoesOnPerAddress(): void
    {
        // D7: a new one.
        self::customerRegister($this->client, ' Canary-7F3A@Example.org ', ['firstName' => ' Rita ', 'lastName' => 'Registrant', 'locale' => 'de']);
        $first = $this->only();
        self::assertSame(
            [self::ADDRESS, self::ADDRESS, 'Rita', 'Registrant', 'de', 'pending', 1, '2031-03-06 10:00:00', '2031-03-04 10:00:00', '2031-03-04 10:00:00'],
            [$first['email'], $first['pending_email'], $first['first_name'], $first['last_name'], $first['locale'], $first['status'], (int) $first['generation'], $first['expires_at'], $first['pending_since'], $first['created_at']],
        );
        $old = self::tokenOf(self::mailsOf('account-confirm')[0]);
        self::assertNotSame($old, $first['token_hash'], 'The stored form is a hash.');
        self::assertSame(200, self::customerConfirmCheck($this->client, $old)->getStatusCode());

        // D4: the pending one goes on with a new link and the data of this request; its days do not start again.
        $this->clock->advance(3 * 86400);
        self::customerRegister($this->client, self::ADDRESS, ['firstName' => 'Margarita', 'locale' => 'pl']);
        $second = $this->only();
        self::assertSame([$first['id'], 2, 'Margarita', null, 'pl', '2031-03-04 10:00:00'], [$second['id'], (int) $second['generation'], $second['first_name'], $second['last_name'], $second['locale'], $second['pending_since']]);
        self::assertNotSame($first['token_hash'], $second['token_hash']);
        self::assertSame(410, self::customerConfirmCheck($this->client, $old)->getStatusCode(), 'The link of the older generation is dead (R-31-36).');
        $newest = self::mailsOf('account-confirm')[1];
        self::assertSame(200, self::customerConfirmCheck($this->client, self::tokenOf($newest))->getStatusCode());

        // D6: beyond its days it resumes, and the days start again.
        $this->clock->advance(12 * 86400);
        self::customerRegister($this->client, self::ADDRESS);
        $third = $this->only();
        self::assertSame([$first['id'], 3, 'pending', '2031-03-19 10:00:00', '2031-03-04 10:00:00'], [$third['id'], (int) $third['generation'], $third['status'], $third['pending_since'], $third['created_at']]);
    }

    public function testTheNewestEndedRegistrationResumesAndATrashedOneNever(): void
    {
        $older = self::registrationOf(self::ADDRESS, 'expired', '2031-01-01 09:00:00', 2);
        $newer = self::registrationOf(self::ADDRESS, 'expired', '2031-02-01 09:00:00', 4);
        self::customerRegister($this->client, self::ADDRESS);
        self::assertSame(['expired', 2], [self::registrationRow($older)['status'] ?? null, (int) (self::registrationRow($older)['generation'] ?? 0)]);
        self::assertSame(['pending', 5, '2031-03-04 10:00:00'], [self::registrationRow($newer)['status'] ?? null, (int) (self::registrationRow($newer)['generation'] ?? 0), self::registrationRow($newer)['pending_since'] ?? null]);
    }

    /** R-31-95, AK-31-28: a spent mail window and a full queue store nothing, and the link from before still works. */
    #[DataProvider('refusedMails')]
    public function testARefusedMailChangesNothingAndTheEarlierLinkStillRedeems(string $refusal): void
    {
        self::customerRegister($this->client, self::ADDRESS);
        $mail = self::mailsOf('account-confirm')[0];
        $token = self::tokenOf($mail);
        $before = $this->registrations();

        if ('queue' === $refusal) {
            $this->clock->advance(901);
            self::db()->executeStatement('UPDATE settings SET budget_queue_max = 1');
            self::getContainer()->get(EntityManagerInterface::class)->clear();
        }
        $again = self::customerRegister($this->client, self::ADDRESS, ['firstName' => 'Somebody', 'lastName' => 'Else']);

        self::assertSame([202, ''], [$again->getStatusCode(), $again->getContent()]);
        self::assertSame($before, $this->registrations(), 'Generation, hash and names stay.');
        self::assertCount(1, self::mailsOf('account-confirm'));
        self::assertSame(204, self::customerConfirm($this->client, $token)->getStatusCode(), 'The earlier link still redeems.');
    }

    /** @return iterable<string, array{string}> */
    public static function refusedMails(): iterable
    {
        yield 'the mail window of the address is spent' => ['window'];

        yield 'the queue is full' => ['queue'];
    }

    /**
     * Somebody whose invitation ran out registers. "You already have an account" would send them to a sign-in without a
     * password; they get the invitation again, and the link from before is dead.
     */
    public function testAnInvitedPersonGetsTheInvitationAgainWithALinkThatWorks(): void
    {
        ['customer' => $customer, 'account' => $account] = self::customerWith(self::ADDRESS, 'invited', firstName: 'Stafftyped');
        self::assertNotNull($account);
        self::db()->insert('invitation', ['id' => Uuid::v7()->toRfc4122(), 'user_id' => $account, 'purpose' => 'invite', 'entry' => 'account', 'token_hash' => str_repeat('0', 64), 'expires_at' => '2031-03-03 10:00:00', 'security_version' => 1, 'created_at' => '2031-03-01 10:00:00']);
        $before = $this->people();
        self::assertSame(202, self::customerRegister($this->client, self::ADDRESS, ['firstName' => 'Somebody', 'locale' => 'de'])->getStatusCode());

        self::assertSame(['account-invitation'], self::db()->fetchFirstColumn('SELECT occasion FROM mail_intent'));
        $mail = self::mailsOf('account-invitation')[0];
        $hash = self::getContainer()->get(LinkTokens::class)->hashOf(LinkPurpose::Invite, self::tokenOf($mail));
        self::assertSame([[$mail->recordId, $hash, '2031-03-06 10:00:00']], self::db()->fetchAllNumeric('SELECT id, token_hash, expires_at FROM invitation WHERE revoked_at IS NULL AND accepted_at IS NULL AND user_id = ?', [$account]), 'One open link, and the mail carries it.');
        self::assertSame([$before, []], [$this->people(), $this->registrations()], 'Customer ' . $customer . ' and account are as before, and there is no registration.');

        foreach (['Stafftyped', 'Somebody'] as $name) {
            self::assertStringNotContainsString($name, $this->rendered($mail->id));
        }
        $transport = $this->transport();
        (self::getContainer()->get(SendMailIntentHandler::class))(new SendMailIntent($mail->id));
        self::assertCount(1, $transport->accepted);
    }

    /** With the mail window spent the work stays that of an unknown address, whatever the state. */
    #[DataProvider('states')]
    public function testASpentMailWindowDoesTheSameWorkForEveryState(string $state, string $row, string $mail): void
    {
        $this->given($state);
        self::customerRegister($this->client, self::ADDRESS);
        $stored = [$this->registrations(), $this->people()];
        [$answer, , $statements] = $this->observed(self::ADDRESS);
        self::assertSame($stored, [$this->registrations(), $this->people()], $row . ': nothing is stored.');
        self::assertCount(1, self::mailsOf($mail), 'No second mail.');

        $this->forget();
        self::customerRegister($this->client, self::ADDRESS);
        [$reference, , $referenceStatements] = $this->observed(self::ADDRESS);
        self::assertSame($reference, $answer);
        self::assertSame($this->kinds($referenceStatements), $this->kinds($statements));
    }

    /** A quoted local part has any number of spellings for one mailbox, and each would have windows of its own. */
    public function testOneMailboxHasOneWindowHoweverItIsSpelled(): void
    {
        $answers = [];

        foreach (['vera@example.org', '"vera"@example.org', '"v\\era"@example.org', '"\\v\\e\\r\\a"@example.org', '"ve"."ra"@example.org', 'vera@example.org.', 'vera@EXAMPLE.org', ' ve ra@example.org', '<vera@example.org>', 'vera(x)@example.org', 'vera+1@example.org'] as $i => $spelling) {
            $answers[$spelling] = self::customerRegister($this->client, $spelling, [], '198.51.100.' . (30 + $i))->getStatusCode();
        }
        self::assertEqualsCanonicalizing(['vera@example.org', 'vera+1@example.org'], self::db()->fetchFirstColumn('SELECT address FROM mail_intent'), json_encode($answers, \JSON_THROW_ON_ERROR));
        $refused = self::customerRegister($this->client, '"vera"@example.org');
        self::assertSame([422, [['field' => 'email', 'code' => 'invalid']]], [$refused->getStatusCode(), $refused->toArray(false)['violations']]);
    }

    /**
     * The window of a registration belongs to the registration alone: a customer who asks for an address that is not theirs
     * must not keep its holder from registering (L-REG, L-EMAIL).
     */
    public function testTheChangeOfAnAddressDoesNotHoldBackARegistrationForIt(): void
    {
        self::customerWith('mallory@example.org');
        self::assertSame(200, self::customerSignIn($this->client, 'mallory@example.org')->getStatusCode());
        self::assertSame(202, $this->client->request('POST', '/api/customer/email', ['headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'application/json'], 'json' => ['newEmail' => self::ADDRESS, 'password' => self::CUSTOMER_PASSWORD]])->getStatusCode());
        $this->clock->advance(60);
        self::assertSame(202, self::customerRegister($this->client, self::ADDRESS, from: '198.51.100.8')->getStatusCode());
        self::assertCount(1, self::mailsOf('account-confirm'));
    }

    /** R-31-96: at dispatch only the mail of the current generation goes out. */
    public function testAQueuedMailOfAnOlderGenerationIsRefusedAtDispatch(): void
    {
        $transport = $this->transport();
        self::customerRegister($this->client, self::ADDRESS);
        $this->clock->advance(901);
        self::customerRegister($this->client, self::ADDRESS);
        [$older, $newer] = self::mailsOf('account-confirm');

        foreach ([$older, $newer] as $mail) {
            (self::getContainer()->get(SendMailIntentHandler::class))(new SendMailIntent($mail->id));
        }
        self::assertSame(['cancelled', 'registration_replaced'], array_values((array) self::db()->fetchAssociative('SELECT status, failure_reason FROM mail_intent WHERE id = ?', [$older->id])));
        self::assertSame('accepted', self::db()->fetchOne('SELECT status FROM mail_intent WHERE id = ?', [$newer->id]));
        self::assertCount(1, $transport->accepted);
    }

    /** @return iterable<string, array{string, string}> */
    public static function deadMails(): iterable
    {
        yield 'the link expired while the mail waited' => ['late', 'registration_ended'];

        yield 'staff moved the registration to the trash' => ["UPDATE customer_registration SET status = 'trash', pending_email = NULL, token_hash = NULL, expires_at = NULL, generation = generation + 1", 'registration_replaced'];

        yield 'the registration is gone' => ['DELETE FROM customer_registration', 'registration_unknown'];

        yield 'staff invited the address' => ['invited', 'registration_account'];

        yield 'the address got an account' => ['active', 'registration_account'];

        yield 'the guest was moved to the trash' => ['guest-trash', 'registration_trash'];

        yield 'only invited customers register now' => ['mode', 'registration_closed'];

        yield 'the customer area was switched off' => ['area', 'registration_area_off'];
    }

    /** The same rule as the check of the link: a mail whose link would be refused does not go out. */
    #[DataProvider('deadMails')]
    public function testAQueuedMailWhoseLinkIsDeadIsRefusedAtDispatch(string $change, string $reason): void
    {
        $transport = $this->transport();
        self::customerRegister($this->client, self::ADDRESS);

        match ($change) {
            'late'                             => $this->clock->advance(172800),
            'invited', 'active', 'guest-trash' => $this->given($change),
            'mode'                             => self::registrationMode('invitation'),
            'area'                             => self::customerAreaOn(false),
            default                            => self::db()->executeStatement($change),
        };
        $mail = self::mailsOf('account-confirm')[0];
        (self::getContainer()->get(SendMailIntentHandler::class))(new SendMailIntent($mail->id));
        self::assertSame(['cancelled', $reason], array_values((array) self::db()->fetchAssociative('SELECT status, failure_reason FROM mail_intent WHERE id = ?', [$mail->id])));
        self::assertCount(0, $transport->accepted);
    }

    public function testTheMailsNameNobodyAndCarryNoTextOfTheForm(): void
    {
        self::customerRegister($this->client, self::ADDRESS, ['firstName' => 'Win-a-prize', 'lastName' => 'at evil.example', 'locale' => 'de']);
        $confirm = self::mailsOf('account-confirm')[0];
        $rendered = $this->rendered($confirm->id);
        self::assertStringContainsString('/de/konto/adresse-bestaetigen?token=', $rendered);
        self::assertStringContainsString('Guten Tag', $rendered);
        self::assertStringContainsString('Europe/Berlin', $rendered, 'The end of the link in the time zone of the site.');

        foreach (['Win-a-prize', 'evil.example'] as $text) {
            self::assertStringNotContainsString($text, $rendered, 'The form is free text of somebody nobody has proven.');
            self::assertStringNotContainsString($text, (string) json_encode($confirm->payload()));
        }

        // The holder of the address reads that somebody asked, in the language of the request and without a name.
        $known = self::customerWith('holder@example.org', firstName: 'Holda', lastName: 'Private');
        self::customerRegister($this->client, 'holder@example.org', ['firstName' => 'Stranger', 'locale' => 'fr'], '198.51.100.8');
        $notice = self::mailsOf('account-exists')[0];
        $text = $this->rendered($notice->id);
        self::assertStringContainsString('/fr/compte/connexion', $text);

        foreach (['Holda', 'Private', 'Stranger', 'token='] as $word) {
            self::assertStringNotContainsString($word, $text);
        }
        self::assertNull($notice->accountOwnerId, 'A neutral notice carries no owner (R-95-15).');
        self::assertSame([$known['account'], 'account'], array_values((array) self::db()->fetchAssociative('SELECT user_id, entry FROM reset_mail_record WHERE id = ?', [$notice->recordId])), 'A private record ties it to the account for the erasure.');
    }

    /** R-31-54 and section 9: closed modes answer like the open one, store nothing and send nothing. */
    public function testClosedModesGiveTheSameAnswerAndDoNothing(): void
    {
        [$open] = $this->observed('open@example.org');

        foreach (['invitation', 'off'] as $index => $mode) {
            self::registrationMode($mode);
            $before = [$this->registrations(), (int) self::db()->fetchOne('SELECT COUNT(*) FROM mail_intent')];
            [$closed] = $this->observed('closed' . $index . '@example.org');
            self::assertSame($open, $closed, $mode);
            self::assertSame($before, [$this->registrations(), (int) self::db()->fetchOne('SELECT COUNT(*) FROM mail_intent')], $mode);
        }
    }

    public function testTheWindowsRefuseByClientAndByAddressWhateverTheState(): void
    {
        self::customerWith('known@example.org');

        foreach (['known@example.org', 'unknown@example.org'] as $index => $address) {
            // Three of one address from three clients, then the fourth.
            for ($i = 0; $i < 3; ++$i) {
                self::assertSame(202, self::customerRegister($this->client, $address, from: '203.0.' . $index . '.' . (10 + $i))->getStatusCode());
            }
            $refused = self::customerRegister($this->client, $address, from: '203.0.' . $index . '.99');
            self::assertSame([429, 'rate_limited'], [$refused->getStatusCode(), $refused->toArray(false)['code']]);
            self::assertSame('3600', $refused->getHeaders(false)['retry-after'][0]);
        }

        for ($i = 0; $i < 5; ++$i) {
            self::assertSame(202, self::customerRegister($this->client, 'person' . $i . '@example.org', from: '192.0.2.1')->getStatusCode());
        }
        self::assertSame(429, self::customerRegister($this->client, 'person6@example.org', from: '192.0.2.1')->getStatusCode());
    }

    /** R-31-46: the 51st mail of an hour is left out silently, for a known address as for an unknown one. */
    public function testTheMailAllowanceOfTheSiteIsSilent(): void
    {
        $budgets = self::getContainer()->get(RegistrationBudgets::class);

        for ($i = 0; $i < 50; ++$i) {
            self::assertTrue($budgets->mail('person' . $i . '@example.org'));
        }
        self::customerWith('known@example.org');

        foreach (['known@example.org', 'unknown@example.org'] as $address) {
            $response = self::customerRegister($this->client, $address);
            self::assertSame([202, ''], [$response->getStatusCode(), $response->getContent()]);
            self::assertSame([['WARNING', 'site_allowance']], $this->logged(), 'Only the log tells the operator.');
        }
        self::assertSame([[], 0], [$this->registrations(), (int) self::db()->fetchOne('SELECT COUNT(*) FROM mail_intent')]);
        self::customerRegister($this->client, 'unknown@example.org');
        self::assertSame([['INFO', 'cooldown']], $this->logged(), 'The window of one address is nothing to act on.');
    }

    public function testTheFormIsCheckedBeforeAnythingAboutTheAddress(): void
    {
        $windows = $this->windows();
        // Another purpose, no token, and a filled honeypot.
        $foreign = self::registrationPost($this->client, '/api/customer/register', 'confirm', ['email' => self::ADDRESS, 'locale' => 'en']);
        self::assertSame([422, 'token_invalid'], [$foreign->getStatusCode(), $foreign->toArray(false)['code']]);
        $bare = $this->client->request('POST', '/api/customer/register', ['headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'application/json'], 'json' => ['email' => self::ADDRESS, 'locale' => 'en']]);
        self::assertSame('token_invalid', $bare->toArray(false)['code']);
        self::assertSame([202, ''], [self::customerRegister($this->client, self::ADDRESS, ['hp' => 'http://spam.example'])->getStatusCode(), self::customerRegister($this->client, self::ADDRESS, ['hp' => 'x'])->getContent()]);

        foreach ([['status' => 'active'], ['name' => 'Rita'], ['password' => 'a long enough password'], ['phone' => '1'], ["\0email" => self::ADDRESS]] as $extra) {
            self::assertSame('invalid_request', self::customerRegister($this->client, self::ADDRESS, $extra)->toArray(false)['code']);
        }
        $invalid = self::customerRegister($this->client, 'no address', ['firstName' => str_repeat('x', 101), 'lastName' => "a\nb", 'locale' => 'xx']);
        self::assertSame(422, $invalid->getStatusCode());
        self::assertEqualsCanonicalizing(['email', 'firstName', 'lastName', 'locale'], array_column($invalid->toArray(false)['violations'], 'field'));
        self::assertSame(413, self::customerRegister($this->client, self::ADDRESS, ['firstName' => str_repeat('x', 5000)])->getStatusCode());
        self::assertSame(403, $this->client->request('POST', '/api/customer/register', ['headers' => ['Origin' => 'https://evil.example', 'Content-Type' => 'application/json'], 'body' => '{}'])->getStatusCode());
        self::assertSame($windows, $this->windows(), 'No window was spent.');
        self::assertSame([[], 0], [$this->registrations(), (int) self::db()->fetchOne('SELECT COUNT(*) FROM mail_intent')]);
    }

    public function testWithTheModuleOffTheRoutesAreGoneAndNothingIsSpent(): void
    {
        self::customerAreaOn(false);
        $windows = $this->windows();

        foreach ([self::customerRegister($this->client, self::ADDRESS), self::customerConfirmCheck($this->client, str_repeat('a', 43)), self::customerConfirm($this->client, str_repeat('a', 43))] as $response) {
            self::assertSame(404, $response->getStatusCode());
        }
        self::assertSame($windows, $this->windows());
        self::assertSame([0, []], [$this->hasher->hashed, $this->registrations()]);
    }

    /** @param array<mixed> $options */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new PersonQueryKernel('test', true);
    }

    private function given(string $state): void
    {
        foreach (explode('+', $state) as $part) {
            match ($part) {
                'unknown'                          => null,
                'staff'                            => self::staff(self::ADDRESS),
                'disabled-today'                   => self::staff(self::ADDRESS, 'deactivated', [Profile::Customer]),
                'today'                            => self::staff(self::ADDRESS, profiles: [Profile::Customer]),
                'suppressed'                       => self::db()->insert('mail_suppression', ['id' => Uuid::v7()->toRfc4122(), 'address' => self::ADDRESS, 'reason' => 'hard_bounce', 'status_code' => '5.1.1', 'created_at' => '2031-03-01 10:00:00']),
                'guest'                            => self::customerWith(self::ADDRESS, null),
                'beside'                           => $this->beside(null),
                'beside-first'                     => $this->beside(null, true),
                'company'                          => self::db()->update('customer', ['kind' => 'company', 'company_name' => 'Canary Ltd'], ['id' => self::customerWith(self::ADDRESS, null)['customer']]),
                'beside-invited'                   => $this->beside('invited'),
                'beside-active'                    => $this->beside('active'),
                'contact'                          => self::db()->insert('customer_contact', ['id' => Uuid::v7()->toRfc4122(), 'customer_id' => self::customerWith('buyer@example.org')['customer'], 'person_id' => null, 'kind' => 'email', 'value' => self::ADDRESS, 'source' => 'staff', 'created_at' => '2031-03-01 10:00:00', 'updated_at' => '2031-03-01 10:00:00']),
                'guest-trash'                      => self::customerWith(self::ADDRESS, null, 'trash'),
                'active-trash'                     => self::customerWith(self::ADDRESS, 'active', 'trash'),
                'invited', 'deactivated', 'active' => self::customerWith(self::ADDRESS, $part),
                'unknown-state'                    => self::db()->executeStatement("UPDATE customer_account SET status = 'frozen' WHERE id = ?", [self::customerWith(self::ADDRESS)['account']]),
                'pending'                          => self::registrationOf(self::ADDRESS),
                'restored'                         => self::db()->executeStatement('UPDATE customer_registration SET token_hash = NULL, expires_at = NULL WHERE id = ?', [self::registrationOf(self::ADDRESS, generation: 3)]),
                'overdue'                          => self::registrationOf(self::ADDRESS, since: '2031-02-18 10:00:00'),
                'expired'                          => self::registrationOf(self::ADDRESS, 'expired', '2031-02-20 09:00:00', 2),
                'trash'                            => self::registrationOf(self::ADDRESS, 'trash', '2031-01-20 09:00:00', 2),
                default                            => throw new \LogicException($part),
            };
        }
        $this->hasher->hashed = 0;
        $this->hasher->verified = [];
    }

    /** @param 'invited'|'active'|null $account of the person of the address, who stands beside a colleague with an account */
    private function beside(?string $account, bool $first = false): void
    {
        self::personBeside(self::customerWith('colleague@example.org')['customer'], self::ADDRESS, $account, $first);
    }

    /** Removes everything that is known, so that the same address is a stranger's. */
    private function forget(): void
    {
        foreach (['customer_registration', 'customer_account', 'customer_contact', 'customer_person', 'customer', 'app_user', 'mail_event', 'mail_intent', 'mail_suppression', 'reset_mail_record', 'messenger_messages', 'rate_limit_states'] as $table) {
            self::db()->executeStatement('DELETE FROM ' . $table);
        }
    }

    /**
     * One request as an observer outside and the database see it.
     *
     * @return array{array{status: int, headers: array<string, list<string>>, body: string}, array<string, string>, list<string>}
     */
    private function observed(string $address): array
    {
        // Not the first request of the process, which also reads what later ones find in memory.
        self::customerRegister($this->client, 'warm-up@example.org', from: '192.0.2.200');
        self::db()->executeStatement("DELETE FROM customer_registration WHERE email = 'warm-up@example.org'");
        self::db()->executeStatement("DELETE FROM mail_intent WHERE address = 'warm-up@example.org'");
        self::getContainer()->get(EntityManagerInterface::class)->clear();
        $log = $this->log();
        $log->beginCapture();
        $response = self::customerRegister($this->client, $address);
        $headers = array_diff_key($response->getHeaders(false), ['date' => true]);
        // The lock store prunes expired keys in one of a hundred requests, by chance and whatever the address.
        $statements = array_values(array_filter(
            array_map(static fn (array $one): string => $one['sql'], $log->endCapture()),
            static fn (string $sql): bool => !str_starts_with($sql, 'DELETE FROM lock_keys WHERE key_expiration <='),
        ));

        return [['status' => $response->getStatusCode(), 'headers' => $headers, 'body' => $response->getContent(false)], $this->windows(), $statements];
    }

    private function transport(): RecordingTransport
    {
        $transport = new RecordingTransport();
        self::getContainer()->get(SwitchableTransportFactory::class)->use($transport);

        return $transport;
    }

    private function log(): ContentQueryCounter
    {
        $kernel = self::$kernel;
        self::assertInstanceOf(PersonQueryKernel::class, $kernel);

        return $kernel->queryCounter();
    }

    /**
     * How many statements of each kind, without their tables: a write is a write, a read is a read. The order of one
     * write within the transaction differs, because Doctrine keeps the private record of a notice until it flushes.
     *
     * @param list<string> $statements
     *
     * @return array<string, int>
     */
    private function kinds(array $statements): array
    {
        $kinds = array_count_values(array_map(static function (string $sql): string {
            $verb = strtoupper(explode(' ', ltrim($sql), 2)[0]);

            return \in_array($verb, ['INSERT', 'UPDATE'], true) ? 'write' : $verb;
        }, $statements));
        ksort($kinds);

        return $kinds;
    }

    /**
     * @param list<string> $statements
     *
     * @return list<string> the ones that name this table
     */
    private function naming(string $table, array $statements): array
    {
        return array_values(array_filter($statements, static fn (string $sql): bool => 1 === preg_match('/\b(?:FROM|JOIN|INTO|UPDATE)\s+"?`?' . $table . '\b/i', $sql)));
    }

    /**
     * The state holds what is spent and since when, on the application clock. `expires_at` is left out: the store takes it
     * from the real clock, so two equal answers a second apart would differ.
     *
     * @return array<string, string> the limiter rows, state by key
     */
    private function windows(): array
    {
        /** @var array<string, string> $rows */
        $rows = self::db()->fetchAllKeyValue('SELECT id, state FROM rate_limit_states ORDER BY id');

        return $rows;
    }

    /** @return list<array{string, mixed}> level and result of the requests of the last request cycle */
    private function logged(): array
    {
        $handler = self::getContainer()->get('monolog.handler.main');
        self::assertInstanceOf(TestHandler::class, $handler);

        return array_values(array_map(
            static fn (LogRecord $record): array => [$record->level->getName(), $record->context['result'] ?? null],
            array_filter($handler->getRecords(), static fn (LogRecord $record): bool => 'customer_registration_requested' === ($record->context['event'] ?? null)),
        ));
    }

    /** @return list<array<string, mixed>> */
    private function registrations(): array
    {
        return self::db()->fetchAllAssociative('SELECT * FROM customer_registration ORDER BY id');
    }

    /** @return array<string, mixed> */
    private function only(): array
    {
        $rows = $this->registrations();
        self::assertCount(1, $rows);

        return $rows[0];
    }

    /** @return list<list<array<string, mixed>>> customers, accounts and staff, byte for byte */
    private function people(): array
    {
        return array_map(static fn (string $table): array => self::db()->fetchAllAssociative('SELECT * FROM ' . $table . ' ORDER BY id'), ['customer', 'customer_person', 'customer_contact', 'customer_account', 'app_user']);
    }

    private function rendered(string $intentId): string
    {
        $intent = self::getContainer()->get(\App\Core\Mail\Application\MailIntents::class)->get($intentId);
        self::assertNotNull($intent);
        $mail = self::getContainer()->get(MailMessageBuilder::class)->build($intent)->email;

        return StreamContents::read($mail->getTextBody() ?? '') . StreamContents::read($mail->getHtmlBody() ?? '');
    }
}
