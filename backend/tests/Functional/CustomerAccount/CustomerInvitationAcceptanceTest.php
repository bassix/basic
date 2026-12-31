<?php

declare(strict_types=1);

namespace App\Tests\Functional\CustomerAccount;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Identity\Domain\LinkPurpose;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\CustomerAccountPages;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\CustomerAccounts;
use App\Tests\Support\CustomerLinks;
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

/**
 * The link of an invitation (#2513; plan 31, R-31-35, R-31-37, R-31-38, R-31-100, the first half of AK-31-30). Every dead
 * link is tried twice: found dead by the first look, and killed between the first look and the locks.
 */
#[Group('critical')]
final class CustomerInvitationAcceptanceTest extends ApiTestCase
{
    use CustomerAccounts;
    use CustomerLinks;
    use CustomerRegistrations;
    use StaffAccounts;

    private const string ADDRESS = 'mara@example.org';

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
        self::getContainer()->set(CustomerAccountPages::class, new CustomerAccountPages(true));
        self::customerAreaOn();
        self::registrationMode('invitation');
        LeakedPasswordStub::reset();
    }

    #[\Override]
    protected function tearDown(): void
    {
        LeakedPasswordStub::reset();
        parent::tearDown();
    }

    public function testAnAcceptedInvitationGivesThePasswordAndProvesTheMailboxOnce(): void
    {
        [$ids, $token] = $this->invited();
        self::db()->executeStatement("UPDATE customer_person SET profile_source = 'staff' WHERE id = ?", [$ids['person']]);
        $before = (array) self::db()->fetchAssociative('SELECT * FROM customer_person');
        $customer = (array) self::db()->fetchAssociative('SELECT * FROM customer');

        $check = self::invitationCheck($this->client, $token);
        self::assertSame([204, ''], [$check->getStatusCode(), $check->getContent()]);
        self::assertSame([$before, $customer], [(array) self::db()->fetchAssociative('SELECT * FROM customer_person'), (array) self::db()->fetchAssociative('SELECT * FROM customer')], 'The check changes nothing.');
        $response = self::invitationAccept($this->client, $token);
        self::assertSame([204, ''], [$response->getStatusCode(), $response->getContent()]);
        self::assertStringContainsString('no-store', $response->getHeaders()['cache-control'][0]);
        self::assertArrayNotHasKey('set-cookie', $response->getHeaders(), 'A link signs nobody in.');

        self::assertEquals(['verified_at' => '2031-03-04 10:00:00', 'updated_at' => '2031-03-04 10:00:00'] + $before, (array) self::db()->fetchAssociative('SELECT * FROM customer_person'), 'Of the person only the proof changes; what staff typed stays hidden.');
        self::assertEquals(['updated_at' => '2031-03-04 10:00:00', 'revision' => 2] + $customer, (array) self::db()->fetchAssociative('SELECT * FROM customer'));
        self::assertSame(['active', 'hash-of:' . self::NEW_CUSTOMER_PASSWORD, '2031-03-04 10:00:00', 2], array_values((array) self::db()->fetchAssociative('SELECT status, password_hash, confirmed_at, security_version FROM customer_account')));
        self::assertSame([], self::openLinks($ids['account']));

        $after = self::everything();
        self::assertNeutral(self::invitationAccept($this->client, $token, 'another long sentence'));
        self::assertSame($after, self::everything(), 'A link works once.');
        self::assertSame(200, self::customerSignIn($this->client, self::ADDRESS, self::NEW_CUSTOMER_PASSWORD)->getStatusCode());
        self::assertNull($this->client->request('GET', '/api/customer/session')->toArray()['displayName']);
    }

    /** @return iterable<string, array{string, string}> what happens to the link, as SQL or as a step of its own, and why its mail stays */
    public static function deadMails(): iterable
    {
        yield 'the mode changed to off' => ['mode:off', 'invitation_closed'];

        yield 'the link expired' => ['expire', 'invitation_ended'];

        yield 'a newer invitation replaced it' => ['UPDATE invitation SET revoked_at = created_at', 'invitation_ended'];

        yield 'it was used' => ['UPDATE invitation SET accepted_at = created_at', 'invitation_ended'];

        yield 'the customer was moved to the trash' => ["UPDATE customer SET status = 'trash'", 'invitation_trash'];

        yield 'the account was deactivated' => ["UPDATE customer_account SET status = 'deactivated', deactivated_from = 'invited'", 'invitation_state'];

        yield 'the account is active already' => ["UPDATE customer_account SET status = 'active'", 'invitation_state'];

        yield 'the account has a state this version does not know' => ["UPDATE customer_account SET status = 'paused'", 'invitation_state'];

        yield 'the security version of the account rose' => ['UPDATE customer_account SET security_version = security_version + 1', 'invitation_version'];

        // Nobody has the link any more, so the guard of Identity answers for it.
        yield 'the customer was deleted' => ['delete', 'invitation_unknown'];

        yield 'the customer area was switched off' => ['area', 'invitation_area_off'];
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

    /** R-31-38, R-31-100: the neutral 410, and nothing changed. */
    #[DataProvider('deadLinks')]
    public function testADeadLinkIsNeutralAndChangesNothing(string $change): void
    {
        [, $token] = $this->invited();
        $this->kill($change);
        $before = self::everything();

        foreach ([self::invitationCheck($this->client, $token), self::invitationAccept($this->client, $token)] as $response) {
            self::assertNeutral($response);
        }
        self::assertSame($before, self::everything());
        self::assertSame(0, $this->hasher->hashed, 'A dead link costs no hash.');
    }

    /** The same while the password is hashed: what counts is read again under the locks. */
    #[DataProvider('deadLinks')]
    public function testALinkThatDiesDuringTheAcceptanceIsRefusedUnderTheLocks(string $change): void
    {
        [, $token] = $this->invited();
        $before = null;
        $this->hasher->onHash = function () use ($change, &$before): void {
            $this->hasher->onHash = null;
            $this->kill($change);
            $before = self::everything();
        };
        self::assertNeutral(self::invitationAccept($this->client, $token));
        self::assertNotNull($before);
        self::assertSame($before, self::everything());
    }

    /** One rule for the page and for the worker: a mail whose link would be refused does not go out. */
    #[DataProvider('deadMails')]
    public function testTheMailOfADeadLinkStaysUnsent(string $change, string $reason): void
    {
        self::signInAs($this->client, self::staff('operator@example.org'));
        self::assertSame(201, self::staffPost($this->client, 'invitations', ['mainPerson' => ['email' => self::ADDRESS]])->getStatusCode());
        $server = new RecordingTransport();
        self::getContainer()->get(SwitchableTransportFactory::class)->use($server);
        $this->kill($change);
        self::assertSame(['cancelled', $reason], self::deliver(self::mailsOf('account-invitation')[0]));
        self::assertSame([], $server->accepted);
    }

    /** R-31-10, R-31-34, R-31-35: a link counts only in its area, for its purpose and for an account of this area. */
    public function testALinkOfAnotherAreaOrPurposeIsNothingHere(): void
    {
        [$ids, $own] = $this->invited();
        $staff = self::staff('pending@example.org', 'pending');
        $foreign = [
            'a staff invitation'             => self::linkOf($staff, LinkPurpose::Invite, entry: 'admin'),
            'an invitation of today\'s area' => self::linkOf($staff, LinkPurpose::Invite),
            'a reset link of the account'    => self::linkOf($ids['account'], LinkPurpose::Reset),
            'an address change of it'        => self::linkOf($ids['account'], LinkPurpose::EmailChange, newEmail: 'new@example.org'),
            'the entry of the staff area'    => self::linkOf($ids['account'], LinkPurpose::Invite, entry: 'admin'),
            'nothing at all'                 => str_repeat('a', 43),
        ];
        $before = self::everything();

        foreach ($foreign as $kind => $token) {
            self::assertSame(410, self::invitationAccept($this->client, $token)->getStatusCode(), $kind);
        }
        // The page the mail links to asks today's area until the switch (#2515): neutral, and nothing is used up.
        self::assertSame(410, $this->client->request('POST', '/api/invitations/check', ['headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'application/json'], 'json' => ['token' => $own]])->getStatusCode());
        self::assertSame(410, self::registrationPost($this->client, '/api/invitations/accept', 'invite', ['token' => $own, 'password' => self::NEW_CUSTOMER_PASSWORD])->getStatusCode());
        self::assertSame($before, self::everything());
        self::assertSame(204, self::invitationAccept($this->client, $own)->getStatusCode());
    }

    public function testARefusedPasswordLeavesTheLinkUsable(): void
    {
        [, $token] = $this->invited();
        $before = self::everything();
        LeakedPasswordStub::$answers = [LeakedPasswordStub::leaked('a password everybody knows')];

        foreach ([['short', 'too_short'], [str_repeat('x', 129), 'too_long'], [null, 'required'], ['a password everybody knows', 'compromised']] as [$password, $code]) {
            $refused = self::invitationAccept($this->client, $token, $password);
            self::assertSame([422, 'password', $code], [$refused->getStatusCode(), $refused->toArray(false)['violations'][0]['field'], $refused->toArray(false)['violations'][0]['code']]);
        }
        LeakedPasswordStub::$answers = [LeakedPasswordStub::timeout(), LeakedPasswordStub::timeout()];
        self::assertSame('password_check_unavailable', self::invitationAccept($this->client, $token)->toArray(false)['code']);
        self::assertSame($before, self::everything());
        self::assertSame(204, self::invitationAccept($this->client, $token)->getStatusCode());
    }

    /** L-CHECK and L-REDEEM: 60 and 10 an hour per client, and a check spends no redemption. */
    public function testChecksAndAcceptancesHaveWindowsOfTheirOwn(): void
    {
        [, $token] = $this->invited();

        for ($i = 0; $i < 60; ++$i) {
            self::assertSame(204, self::invitationCheck($this->client, $token)->getStatusCode());
        }
        self::assertSame(429, self::invitationCheck($this->client, $token)->getStatusCode());

        for ($i = 0; $i < 10; ++$i) {
            self::assertSame(410, self::invitationAccept($this->client, str_repeat('b', 43))->getStatusCode());
        }
        $spent = self::invitationAccept($this->client, $token);
        self::assertSame([429, '3600'], [$spent->getStatusCode(), $spent->getHeaders(false)['retry-after'][0]]);
        self::assertSame(204, self::invitationAccept($this->client, $token, from: '198.51.100.99')->getStatusCode(), 'Another client is not concerned.');
    }

    /** @param array<mixed> $options */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new PersonKernel('test', true);
    }

    /** @return array{array{customer: string, person: string, account: string}, string} an invited customer and the token of the link */
    private function invited(): array
    {
        $ids = self::customerWith(self::ADDRESS, 'invited');
        $account = (string) $ids['account'];
        $this->hasher->hashed = 0;

        return [['customer' => $ids['customer'], 'person' => $ids['person'], 'account' => $account], self::linkOf($account, LinkPurpose::Invite)];
    }

    private function kill(string $change): void
    {
        match ($change) {
            'mode:off' => self::registrationMode('off'),
            'area'     => self::customerAreaOn(false),
            'expire'   => $this->clock->advance(172800),
            'delete'   => array_map(static fn (string $table): int|string => self::db()->executeStatement('DELETE FROM ' . $table), ['customer_account', 'customer_person', 'customer']),
            default    => self::db()->executeStatement($change),
        };
    }
}
