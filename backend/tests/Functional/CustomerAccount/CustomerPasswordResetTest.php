<?php

declare(strict_types=1);

namespace App\Tests\Functional\CustomerAccount;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\CustomerAccount\Application\CustomerResetRequested;
use App\Core\CustomerAccount\Application\SendCustomerReset;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Identity\Domain\LinkPurpose;
use App\Core\Identity\Domain\Profile;
use App\Core\Shared\Application\Clock;
use App\Core\Site\Infrastructure\Persistence\OperatorSeeder;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\ContentQueryCounter;
use App\Tests\Support\CustomerAccounts;
use App\Tests\Support\CustomerLinks;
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
use Symfony\Component\Messenger\Envelope;
use Symfony\Component\Messenger\Exception\TransportException;
use Symfony\Component\Messenger\Transport\TransportInterface;
use Symfony\Component\Mime\Email;
use Symfony\Component\Uid\Uuid;
use Symfony\Contracts\HttpClient\ResponseInterface;

/**
 * "Forgot password" and the reset link of the customer area (#2513; plan 31, R-31-34 to R-31-38, R-31-46, R-31-55,
 * R-31-56, L-FORGOT, AK-31-15): no answer, header, counter or amount of work tells the states of an address apart, and
 * a reset ends everything of the customer and nothing of a staff account with the same address.
 */
#[Group('critical')]
final class CustomerPasswordResetTest extends ApiTestCase
{
    use CustomerAccounts;
    use CustomerLinks;
    use CustomerRegistrations;
    use StaffAccounts;

    private const string ADDRESS = 'canary-3c1e@example.org';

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
    }

    /** @return iterable<string, array{string, bool}> the state of the address, and whether a mail goes out */
    public static function states(): iterable
    {
        yield 'unknown' => ['unknown', false];

        yield 'no address at all' => ['invalid', false];

        yield 'no address at all, and a customer holds the address that is looked up instead' => ['invalid+stand-in', false];

        yield 'used by staff only' => ['staff', false];

        yield 'a customer of today in app_user' => ['today', false];

        yield 'a waiting registration' => ['registered', false];

        yield 'guest' => ['guest', false];

        yield 'guest in the trash' => ['guest-trash', false];

        yield 'invited' => ['invited', false];

        yield 'deactivated' => ['deactivated', false];

        yield 'an account in the trash' => ['active-trash', false];

        yield 'a state this version does not know' => ['paused', false];

        yield 'active' => ['active', true];

        yield 'active, beside a staff account' => ['active+staff', true];

        yield 'active, with a link of the last minutes' => ['active+link', false];

        yield 'active, mails to the address are blocked' => ['active+suppressed', true];
    }

    /** R-31-56: every state against an unknown address, in answer, counters and work; the worker alone makes the difference. */
    #[DataProvider('states')]
    public function testEveryAddressGetsTheSameAnswerForTheSameWork(string $state, bool $mail): void
    {
        $address = str_starts_with($state, 'invalid') ? 'no address' : self::ADDRESS;
        $this->given($state);
        $before = self::everything();
        [$answer, $windows, $statements] = $this->observed($address);
        self::assertSame($before, self::everything(), 'The request itself stores nothing about the address.');
        self::assertSame([0, []], [$this->hasher->hashed, $this->hasher->verified], 'No password work.');
        $queued = self::handleResetRequests();
        self::assertCount(1, $queued, 'One message for the worker, whatever the state.');
        self::assertCount($mail ? 1 : 0, self::mailsOf('password-reset'));

        // The same request for an address nobody knows, in a system without any state.
        $this->forget();
        [$reference, $referenceWindows, $referenceStatements] = $this->observed($address);
        self::assertSame($reference, $answer, 'Status, headers and body.');
        self::assertSame([202, ''], [$answer['status'], $answer['body']]);
        self::assertSame($referenceWindows, $windows, 'The same windows with the same counters.');
        self::assertSame($referenceStatements, $statements, 'The very same statements in the same order.');
        self::assertCount(1, $this->naming('customer', $statements), 'One lookup.');
        self::assertSame([], [...$this->naming('app_user', $statements), ...$this->naming('password_reset_request', $statements), ...$this->naming('mail_intent', $statements)], 'No staff account, no link and no mail is looked at (R-31-55).');

        // Nothing in the queue names the address either.
        self::assertStringNotContainsString(self::ADDRESS, (string) json_encode($queued));
    }

    /** The third request of a day and the ones after it do the same work as well. */
    #[DataProvider('states')]
    public function testTheRequestBeyondTheFreeOnesDoesTheSameWorkForEveryState(string $state, bool $mail): void
    {
        $address = str_starts_with($state, 'invalid') ? 'no address' : self::ADDRESS;
        $answers = [];

        foreach ([$state, 'unknown'] as $one) {
            $this->given($one);
            self::customerForgot($this->client, $address, from: '203.0.113.1');
            self::customerForgot($this->client, $address, from: '203.0.113.2');
            $answers[] = $this->observed($address);
            $queued = self::handleResetRequests();
            self::assertNotNull(array_last($queued)?->noticeWindow, 'The operator is due a notice.');
            $this->forget();
        }
        self::assertSame($answers[1], $answers[0], $mail ? 'known' : 'unknown');
    }

    public function testAnActiveCustomerGetsOneLinkAndTheNewerEndsTheOlder(): void
    {
        $transport = new RecordingTransport();
        self::getContainer()->get(SwitchableTransportFactory::class)->use($transport);
        $ids = self::customerWith(self::ADDRESS);
        self::db()->executeStatement("UPDATE customer_person SET locale = 'pl' WHERE id = ?", [$ids['person']]);
        self::customerForgot($this->client, ' Canary-3C1E@Example.org ');
        self::handleResetRequests();
        $first = self::mailsOf('password-reset')[0];
        $row = (array) self::db()->fetchAssociative('SELECT * FROM password_reset_request');
        self::assertSame([$ids['account'], 'account', 1, '2031-03-04 11:00:00', null], [$row['user_id'], $row['entry'], (int) $row['security_version'], $row['expires_at'], $row['used_at']]);
        self::assertNotSame(self::tokenOf($first), $row['token_hash'], 'The stored form is a hash.');
        self::assertNull($first->accountOwnerId, 'A neutral mail carries no owner (R-95-15).');
        self::assertSame([$ids['account'], 'account'], array_values((array) self::db()->fetchAssociative('SELECT user_id, entry FROM reset_mail_record WHERE id = ?', [$first->recordId])), 'A private record ties it to the account for the erasure.');
        self::assertSame(204, self::customerResetCheck($this->client, self::tokenOf($first))->getStatusCode());

        // Within 15 minutes nothing goes out.
        self::customerForgot($this->client, self::ADDRESS, from: '203.0.113.1');
        self::handleResetRequests();
        self::assertCount(1, self::mailsOf('password-reset'));

        $this->clock->advance(901);
        self::customerForgot($this->client, self::ADDRESS, from: '203.0.113.2');
        self::handleResetRequests();
        [$first, $second] = self::mailsOf('password-reset');
        self::assertNeutral(self::customerResetCheck($this->client, self::tokenOf($first)));
        self::assertSame(['cancelled', 'password_reset_ended'], self::deliver($first));
        self::assertSame(['accepted', null], self::deliver($second));
        self::assertInstanceOf(Email::class, $transport->accepted[0]);
        self::assertStringContainsString('/pl/konto/', StreamContents::read($transport->accepted[0]->getTextBody() ?? ''));
        self::assertSame(204, self::customerResetCheck($this->client, self::tokenOf($second))->getStatusCode());
        $this->clock->advance(3600);
        self::assertNeutral(self::customerResetCheck($this->client, self::tokenOf($second)));
    }

    /** L-FORGOT: the operator hears of the third request of a day once, and only about an account that exists. */
    public function testTheOperatorHearsOnceADayThatSomebodyKeepsAsking(): void
    {
        self::getContainer()->get(OperatorSeeder::class)->seed();
        self::customerWith(self::ADDRESS);

        foreach ([self::ADDRESS, 'nobody@example.org'] as $address) {
            for ($i = 1; $i <= 3; ++$i) {
                self::assertSame(202, self::customerForgot($this->client, $address, from: '203.0.113.' . $i)->getStatusCode());
            }
        }
        self::handleResetRequests();
        $notices = self::mailsOf('password-reset-requests');
        self::assertCount(1, $notices, 'One system recipient, one notice, and none about the unknown address.');
        self::assertStringContainsString(self::ADDRESS, (string) json_encode($notices[0]->payload()));
        self::assertSame('account', self::db()->fetchOne('SELECT entry FROM reset_mail_record WHERE id = ?', [$notices[0]->recordId]), 'It names the address, so the erasure has to find it.');
        $this->clock->advance(3601);
        self::customerForgot($this->client, self::ADDRESS);
        self::handleResetRequests();
        self::assertCount(1, self::mailsOf('password-reset-requests'));
        self::assertCount(2, self::mailsOf('password-reset'));
    }

    /** @return iterable<string, array{string}> what happens to the account while the message waits */
    public static function changesWhileItWaits(): iterable
    {
        yield 'staff deactivate it' => ["UPDATE customer_account SET status = 'deactivated', deactivated_from = 'active', security_version = security_version + 1"];

        yield 'the customer closes it, or staff move the customer to the trash' => ["UPDATE customer SET status = 'trash', trashed_at = '2031-03-04 10:00:00'"];

        yield 'it is deleted' => ['DELETE FROM customer_account'];

        yield 'it gets another address' => ["UPDATE customer_person SET email = 'moved@example.org'"];
    }

    /** The worker decides on the state it finds under the lock, not on the one at the request. */
    #[DataProvider('changesWhileItWaits')]
    public function testAnAccountThatChangedWhileTheMessageWaitedGetsNothing(string $change): void
    {
        self::customerWith(self::ADDRESS);
        self::customerForgot($this->client, self::ADDRESS);
        self::db()->executeStatement($change);
        $before = self::everything();
        self::assertCount(1, self::handleResetRequests());
        self::assertSame($before, self::everything(), 'No link and no mail.');
    }

    /** A request that waited longer than its link would have lived is dropped; one that waited that long exactly is not. */
    public function testARequestThatWaitedTooLongIsDropped(): void
    {
        self::customerWith(self::ADDRESS);
        self::customerForgot($this->client, self::ADDRESS);
        $this->clock->advance(3601);
        $before = self::everything();
        self::assertCount(1, self::handleResetRequests());
        self::assertSame($before, self::everything(), 'No link and no mail.');
        self::assertContains('too_old', $this->handled());

        self::customerForgot($this->client, self::ADDRESS);
        $this->clock->advance(3600);
        self::handleResetRequests();
        self::assertCount(1, self::mailsOf('password-reset'));
    }

    /** @return iterable<string, array{string}> what ends every open link of an active account */
    public static function earlyEnds(): iterable
    {
        foreach (['staff end all sessions', 'staff deactivate and reactivate', 'the customer changes the password', 'the customer confirms a new address', 'the customer uses the link'] as $end) {
            yield $end => [$end];
        }
    }

    /**
     * Whatever raises the security version ends the links in the same step: their mails do not go out with a dead link, and
     * the 15 minutes hold nobody back who has none any more. The answer of "forgot" does not change by any of it.
     */
    #[DataProvider('earlyEnds')]
    public function testALinkThatEndedEarlyDoesNotDelayTheNextOne(string $end): void
    {
        $ids = self::customerWith(self::ADDRESS);
        $account = (string) $ids['account'];
        $first = self::customerForgot($this->client, self::ADDRESS);
        self::handleResetRequests();
        $token = self::tokenOf(self::mailsOf('password-reset')[0]);
        $change = self::linkOf($account, LinkPurpose::EmailChange, newEmail: 'moved@example.org');
        self::signInAs($this->client, self::staff('operator@example.org'));
        $steps = match ($end) {
            'staff end all sessions'            => [fn (): ResponseInterface => self::staffPost($this->client, self::mainOf($ids['customer']) . '/end-sessions', [])],
            'staff deactivate and reactivate'   => [fn (): ResponseInterface => self::staffPost($this->client, self::mainOf($ids['customer']) . '/deactivate', ['version' => 1]), fn (): ResponseInterface => self::staffPost($this->client, self::mainOf($ids['customer']) . '/reactivate', ['version' => 2])],
            'the customer changes the password' => [fn (): ResponseInterface => self::customerSignIn($this->client, self::ADDRESS), fn (): ResponseInterface => $this->client->request('POST', '/api/customer/change-password', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['currentPassword' => self::CUSTOMER_PASSWORD, 'newPassword' => self::NEW_CUSTOMER_PASSWORD]])],
            'the customer uses the link'        => [fn (): ResponseInterface => self::customerReset($this->client, $token)],
            default                             => [fn (): ResponseInterface => self::customerSignIn($this->client, self::ADDRESS), fn (): ResponseInterface => self::registrationPost($this->client, '/api/customer/email/confirm', 'email-change', ['token' => $change])],
        };

        foreach ($steps as $step) {
            self::assertContains($step()->getStatusCode(), [200, 204]);
        }
        self::assertSame([], self::openLinks($account));
        self::assertSame(['cancelled', 'password_reset_ended'], self::deliver(self::mailsOf('password-reset')[0]));

        $address = (string) self::db()->fetchOne('SELECT email FROM customer_person');
        $this->clock->advance(1);
        $second = self::customerForgot($this->client, $address, from: '203.0.113.9');
        self::assertSame([$first->getStatusCode(), $first->getContent()], [$second->getStatusCode(), $second->getContent()]);
        self::handleResetRequests();
        self::assertSame(['reset'], self::openLinks($account));
        self::assertSame(204, self::customerReset($this->client, self::tokenOf(self::mailsOf('password-reset')[1]), 'one more long passphrase')->getStatusCode());
    }

    /** The queue takes no message: 503 for a customer and for nobody alike, and nothing about it is stored. */
    public function testAQueueThatRefusesTheMessageTellsNothingEither(): void
    {
        self::getContainer()->set('messenger.transport.async', new class() implements TransportInterface {
            public function get(): iterable
            {
                return [];
            }

            public function ack(Envelope $envelope): void
            {
            }

            public function reject(Envelope $envelope): void
            {
            }

            public function send(Envelope $envelope): never
            {
                throw new TransportException('The queue is down.');
            }
        });
        self::customerWith(self::ADDRESS);
        $before = self::everything(['messenger_messages']);
        $answers = [];

        foreach ([self::ADDRESS, 'nobody@example.org', 'no address'] as $address) {
            $response = self::customerForgot($this->client, $address);
            $answers[] = [$response->getStatusCode(), array_diff_key($response->getHeaders(false), ['date' => true, 'expires' => true]), $response->getContent(false)];
        }
        self::assertSame([503, 'store_unavailable'], [$answers[0][0], json_decode($answers[0][2], true, 512, \JSON_THROW_ON_ERROR)['code']]);
        self::assertSame([$answers[0], $answers[0]], [$answers[1], $answers[2]]);
        self::assertSame($before, self::everything(['messenger_messages']));
    }

    /** The worker died after its commit and before it took the message off the queue: one link, one mail, also much later. */
    public function testAMessageDeliveredAgainSendsNoSecondLink(): void
    {
        self::customerWith(self::ADDRESS);
        self::customerForgot($this->client, self::ADDRESS);
        [$message] = self::handleResetRequests();
        $token = self::tokenOf(self::mailsOf('password-reset')[0]);
        $worker = self::getContainer()->get(SendCustomerReset::class);
        $before = self::everything();
        $worker($message);
        self::assertSame($before, self::everything(), 'At once.');
        $this->clock->advance(1800);
        $worker($message);
        self::assertSame($before, self::everything(), 'After the 15 minutes as well.');
        self::assertSame(204, self::customerReset($this->client, $token)->getStatusCode(), 'The one link works.');
        $after = self::everything();
        $worker($message);
        self::assertSame($after, self::everything(), 'And nothing follows a link that was used.');
    }

    /** Two requests that wait side by side leave one link and one mail. */
    public function testTwoWaitingRequestsLeaveOneValidLink(): void
    {
        $account = (string) self::customerWith(self::ADDRESS)['account'];
        self::customerForgot($this->client, self::ADDRESS);
        self::customerForgot($this->client, self::ADDRESS, from: '203.0.113.1');
        self::assertCount(2, self::handleResetRequests());
        self::assertSame([['reset'], 1], [self::openLinks($account), \count(self::mailsOf('password-reset'))]);
    }

    public function testAFullMailQueueStoresNothingAndTheEarlierLinkLives(): void
    {
        $token = self::linkOf((string) self::customerWith(self::ADDRESS)['account'], LinkPurpose::Reset);
        self::db()->executeStatement("UPDATE password_reset_request SET created_at = '2031-03-04 09:30:00'");
        self::db()->executeStatement('UPDATE settings SET budget_queue_max = 0');
        self::getContainer()->get(EntityManagerInterface::class)->clear();
        self::customerForgot($this->client, self::ADDRESS);
        $before = self::everything();
        self::handleResetRequests();
        self::assertSame($before, self::everything());
        self::assertSame(204, self::customerResetCheck($this->client, $token)->getStatusCode());
    }

    public function testTheWindowsRefuseByClientAndByAddressWhateverTheState(): void
    {
        self::customerWith('known@example.org');

        foreach (['known@example.org', 'unknown@example.org'] as $index => $address) {
            for ($i = 0; $i < 3; ++$i) {
                self::assertSame(202, self::customerForgot($this->client, $address, from: '203.0.' . $index . '.' . (10 + $i))->getStatusCode());
            }
            $refused = self::customerForgot($this->client, $address, from: '203.0.' . $index . '.99');
            self::assertSame([429, 'rate_limited', '3600'], [$refused->getStatusCode(), $refused->toArray(false)['code'], $refused->getHeaders(false)['retry-after'][0]]);
        }

        for ($i = 0; $i < 10; ++$i) {
            self::assertSame(202, self::customerForgot($this->client, 'person' . $i . '@example.org', from: '192.0.2.1')->getStatusCode());
        }
        self::assertSame(429, self::customerForgot($this->client, 'person10@example.org', from: '192.0.2.1')->getStatusCode());
        self::assertCount(16, self::handleResetRequests(), 'A refused request queues nothing.');
        // R-31-48: the windows of staff are others.
        self::assertSame(202, self::registrationPost($this->client, '/api/password/forgot', 'forgot', ['email' => 'known@example.org'], '192.0.2.1')->getStatusCode());
    }

    /** AK-31-15 and R-31-35: one change; other sessions, devices and links end; the staff account stays byte for byte. */
    public function testAResetEndsEverythingOfTheCustomerAndNothingOfTheStaffAccount(): void
    {
        $ids = self::customerWith(self::ADDRESS);
        $account = (string) $ids['account'];
        $staff = self::staff(self::ADDRESS);
        self::db()->insert('remember_device', ['id' => Uuid::v7()->toRfc4122(), 'user_id' => $staff, 'label' => 'Staff', 'entry' => 'admin', 'created_at' => 1, 'last_used_at' => 1, 'expires_at' => 1_999_999_999, 'security_version' => 1]);
        self::linkOf($staff, LinkPurpose::Reset, entry: 'admin');
        self::linkOf($staff, LinkPurpose::Reset);
        $ofStaff = $this->staffRows($staff);
        self::assertSame(200, self::customerSignIn($this->client, self::ADDRESS)->getStatusCode());
        self::assertSame(200, $this->client->request('GET', '/api/customer/me')->getStatusCode());
        self::linkOf($account, LinkPurpose::EmailChange, newEmail: 'new@example.org');
        $other = self::linkOf($account, LinkPurpose::Reset);
        $token = self::linkOf($account, LinkPurpose::Reset);

        $response = self::customerReset($this->client, $token);
        self::assertSame([204, ''], [$response->getStatusCode(), $response->getContent()]);
        self::assertStringContainsString('no-store', $response->getHeaders()['cache-control'][0]);
        self::assertArrayNotHasKey('set-cookie', $response->getHeaders(), 'A link signs nobody in.');
        self::assertSame(['hash-of:' . self::NEW_CUSTOMER_PASSWORD, 2, 'active'], array_values((array) self::db()->fetchAssociative('SELECT password_hash, security_version, status FROM customer_account')));
        self::assertSame(401, $this->client->request('GET', '/api/customer/me')->getStatusCode(), 'The session from before has ended.');
        self::assertSame([[], 0], [self::openLinks($account), (int) self::db()->fetchOne('SELECT COUNT(*) FROM remember_device WHERE user_id = ?', [$account])]);
        self::assertSame($ofStaff, $this->staffRows($staff));

        $notice = self::mailsOf('password-reset-notice')[0];
        self::assertSame([$account, false, false], [$notice->accountOwnerId, str_contains((string) json_encode($notice->payload()), self::NEW_CUSTOMER_PASSWORD), str_contains((string) json_encode($notice->payload()), $token)]);

        $after = self::everything();

        foreach ([$token, $other] as $dead) {
            self::assertNeutral(self::customerReset($this->client, $dead, 'another long sentence'));
        }
        self::assertSame($after, self::everything());
        self::assertSame(401, self::customerSignIn($this->client, self::ADDRESS)->getStatusCode(), 'The old password.');
        self::assertSame(200, self::customerSignIn($this->client, self::ADDRESS, self::NEW_CUSTOMER_PASSWORD)->getStatusCode());
    }

    /** @return iterable<string, array{string, ?string}> what happens to the link, and why its mail stays */
    public static function deadMails(): iterable
    {
        yield 'expired' => ['expire', 'password_reset_ended'];

        yield 'used or replaced' => ['UPDATE password_reset_request SET used_at = created_at', 'password_reset_ended'];

        yield 'the customer was moved to the trash' => ["UPDATE customer SET status = 'trash'", 'password_reset_account'];

        yield 'the account was deactivated' => ["UPDATE customer_account SET status = 'deactivated', deactivated_from = 'active'", 'password_reset_account'];

        yield 'the account is only invited' => ["UPDATE customer_account SET status = 'invited'", 'password_reset_account'];

        yield 'a state this version does not know' => ["UPDATE customer_account SET status = 'paused'", 'password_reset_account'];

        yield 'another password change came first' => ['UPDATE customer_account SET security_version = security_version + 1', 'password_reset_version'];

        // The mail of an account that is gone is erased with its reason.
        yield 'the account is gone' => ['DELETE FROM customer_account', null];

        yield 'the customer area was switched off' => ['area', 'password_reset_area_off'];
    }

    /** @return iterable<string, array{string}> the same without the area, where every route is gone */
    public static function deadLinks(): iterable
    {
        foreach (self::deadMails() as $case => [$change]) {
            if ('area' !== $change) {
                yield $case => [$change];
            }
        }
    }

    /** R-31-38: the neutral 410, and nothing changed. */
    #[DataProvider('deadLinks')]
    public function testADeadResetLinkIsNeutralAndChangesNothing(string $change): void
    {
        $token = self::linkOf((string) self::customerWith(self::ADDRESS)['account'], LinkPurpose::Reset);
        $this->kill($change);
        $before = self::everything();

        foreach ([self::customerResetCheck($this->client, $token), self::customerReset($this->client, $token)] as $response) {
            self::assertNeutral($response);
        }
        self::assertSame($before, self::everything());
        self::assertSame(0, $this->hasher->hashed, 'A dead link costs no hash.');
    }

    #[DataProvider('deadLinks')]
    public function testAResetLinkThatDiesDuringTheResetIsRefusedUnderTheLock(string $change): void
    {
        $token = self::linkOf((string) self::customerWith(self::ADDRESS)['account'], LinkPurpose::Reset);
        $before = null;
        $this->hasher->onHash = function () use ($change, &$before): void {
            $this->hasher->onHash = null;
            $this->kill($change);
            $before = self::everything();
        };
        self::assertNeutral(self::customerReset($this->client, $token));
        self::assertNotNull($before);
        self::assertSame($before, self::everything());
    }

    /** One rule for the page and for the worker: a mail whose link would be refused does not go out. */
    #[DataProvider('deadMails')]
    public function testTheMailOfADeadResetLinkStaysUnsent(string $change, ?string $reason): void
    {
        self::customerWith(self::ADDRESS);
        self::customerForgot($this->client, self::ADDRESS);
        self::handleResetRequests();
        $server = new RecordingTransport();
        self::getContainer()->get(SwitchableTransportFactory::class)->use($server);
        $this->kill($change);
        self::assertSame(['cancelled', $reason], self::deliver(self::mailsOf('password-reset')[0]));
        self::assertSame([], $server->accepted);
    }

    /** AK-31-11: a link counts only in its area and for its purpose, in both directions. */
    public function testAResetLinkOfAnotherAreaOrPurposeIsNothingHere(): void
    {
        $account = (string) self::customerWith(self::ADDRESS)['account'];
        $staff = self::staff(self::ADDRESS, profiles: [Profile::Admin, Profile::Customer]);
        $own = self::linkOf($account, LinkPurpose::Reset);
        $foreign = [self::linkOf($staff, LinkPurpose::Reset, entry: 'admin'), self::linkOf($staff, LinkPurpose::Reset), self::linkOf($account, LinkPurpose::Reset, entry: 'admin'), self::linkOf($account, LinkPurpose::EmailChange, newEmail: 'new@example.org'), str_repeat('a', 43)];
        $before = self::everything();

        foreach ($foreign as $token) {
            self::assertNeutral(self::customerReset($this->client, $token));
        }

        // The page the mail links to asks today's area until the switch (#2515), and the staff area knows it neither.
        foreach (['account-reset', 'reset'] as $purpose) {
            self::assertSame(410, self::registrationPost($this->client, '/api/password/reset', $purpose, ['token' => $own, 'password' => self::NEW_CUSTOMER_PASSWORD], '198.51.100.50')->getStatusCode(), $purpose);
        }
        self::assertSame($before, self::everything());
        self::assertSame(204, self::customerReset($this->client, $own, from: '198.51.100.99')->getStatusCode());
    }

    /** A full mail queue drops the notice, never the reset; the password rules use nothing up. */
    public function testTheResetStandsWithoutItsNoticeAndARefusedPasswordUsesNothingUp(): void
    {
        $token = self::linkOf((string) self::customerWith(self::ADDRESS)['account'], LinkPurpose::Reset);
        $before = self::everything();
        self::assertSame('too_short', self::customerReset($this->client, $token, 'short')->toArray(false)['violations'][0]['code']);
        self::assertSame($before, self::everything());
        self::db()->executeStatement('UPDATE settings SET budget_queue_max = 0');
        self::getContainer()->get(EntityManagerInterface::class)->clear();
        self::assertSame(204, self::customerReset($this->client, $token)->getStatusCode());
        self::assertSame([[], 2], [self::mailsOf('password-reset-notice'), (int) self::db()->fetchOne('SELECT security_version FROM customer_account')]);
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
                'unknown', 'invalid'               => null,
                'stand-in'                         => self::customerWith('no-account@invalid.invalid'),
                'staff'                            => self::staff(self::ADDRESS),
                'today'                            => self::staff(self::ADDRESS, profiles: [Profile::Customer]),
                'registered'                       => self::registrationOf(self::ADDRESS),
                'guest'                            => self::customerWith(self::ADDRESS, null),
                'guest-trash'                      => self::customerWith(self::ADDRESS, null, 'trash'),
                'active-trash'                     => self::customerWith(self::ADDRESS, 'active', 'trash'),
                'invited', 'deactivated', 'active' => self::customerWith(self::ADDRESS, $part),
                'paused'                           => self::db()->executeStatement("UPDATE customer_account SET status = 'paused' WHERE id = ?", [self::customerWith(self::ADDRESS)['account']]),
                'link'                             => self::db()->executeStatement("UPDATE password_reset_request SET created_at = '2031-03-04 09:55:00' WHERE token_hash <> ?", [self::linkOf((string) self::db()->fetchOne('SELECT id FROM customer_account'), LinkPurpose::Reset)]),
                'suppressed'                       => self::db()->insert('mail_suppression', ['id' => Uuid::v7()->toRfc4122(), 'address' => self::ADDRESS, 'reason' => 'hard_bounce', 'status_code' => '5.1.1', 'created_at' => '2031-03-01 10:00:00']),
                default                            => throw new \LogicException($part),
            };
        }
        $this->hasher->hashed = 0;
        $this->hasher->verified = [];
    }

    /** Removes everything that is known, so that the same address is a stranger's. */
    private function forget(): void
    {
        foreach (['customer_registration', 'customer_account', 'customer_person', 'customer', 'app_user', 'mail_event', 'mail_intent', 'mail_suppression', 'reset_mail_record', 'password_reset_request', 'messenger_messages', 'rate_limit_states'] as $table) {
            self::db()->executeStatement('DELETE FROM ' . $table);
        }
        self::getContainer()->get(EntityManagerInterface::class)->clear();
    }

    private function kill(string $change): void
    {
        match ($change) {
            'expire' => $this->clock->advance(3600),
            'area'   => self::customerAreaOn(false),
            default  => self::db()->executeStatement($change),
        };
        $this->hasher->hashed = 0;
    }

    /** @return list<list<array<string, mixed>>> */
    private function staffRows(string $id): array
    {
        return [
            self::db()->fetchAllAssociative('SELECT * FROM app_user WHERE id = ?', [$id]),
            self::db()->fetchAllAssociative('SELECT * FROM remember_device WHERE user_id = ?', [$id]),
            self::db()->fetchAllAssociative('SELECT * FROM password_reset_request WHERE user_id = ? ORDER BY id', [$id]),
        ];
    }

    /** @return array<mixed> how the worker handled the requests of this test, from the security log */
    private function handled(): array
    {
        $handler = self::getContainer()->get('monolog.handler.main');
        self::assertInstanceOf(TestHandler::class, $handler);

        return array_map(static fn (LogRecord $record): mixed => $record->context['result'] ?? null, $handler->getRecords());
    }

    /**
     * One request as an observer outside and the database see it.
     *
     * @return array{array{status: int, headers: array<string, list<string>>, body: string}, array<string, string>, list<string>}
     */
    private function observed(string $address): array
    {
        // Not the first request of the process, which also reads what later ones find in memory.
        self::customerForgot($this->client, 'warm-up@example.org', from: '192.0.2.200');
        self::db()->executeStatement('DELETE FROM messenger_messages WHERE body LIKE ?', ['%CustomerResetRequested%' . CustomerResetRequested::NO_ACCOUNT . '%']);
        self::getContainer()->get(EntityManagerInterface::class)->clear();
        $kernel = self::$kernel;
        self::assertInstanceOf(PersonQueryKernel::class, $kernel);
        $log = $kernel->queryCounter();
        self::assertInstanceOf(ContentQueryCounter::class, $log);
        $log->beginCapture();
        $response = self::customerForgot($this->client, $address);
        // Date and Expires hold the real second; the lock store prunes expired keys in one of a hundred requests.
        $statements = array_values(array_filter(
            array_map(static fn (array $one): string => $one['sql'], $log->endCapture()),
            static fn (string $sql): bool => !str_starts_with($sql, 'DELETE FROM lock_keys WHERE key_expiration <='),
        ));

        /** @var array<string, string> $windows */
        $windows = self::db()->fetchAllKeyValue('SELECT id, state FROM rate_limit_states ORDER BY id');

        return [['status' => $response->getStatusCode(), 'headers' => array_diff_key($response->getHeaders(false), ['date' => true, 'expires' => true]), 'body' => $response->getContent(false)], $windows, $statements];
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
}
