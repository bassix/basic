<?php

declare(strict_types=1);

namespace App\Tests\Functional\CustomerAccount;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Identity\Application\AccountErasureLedger;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Identity\Application\ReplayAccountErasures;
use App\Core\Identity\Domain\LinkPurpose;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\CustomerAccountPages;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\AccountErasureRecorder;
use App\Tests\Support\CustomerAccounts;
use App\Tests\Support\CustomerLinks;
use App\Tests\Support\CustomerRegistrations;
use App\Tests\Support\MutableClock;
use App\Tests\Support\PersonKernel;
use App\Tests\Support\RecordingTransport;
use App\Tests\Support\SampleRows;
use App\Tests\Support\SpyPasswordHasher;
use App\Tests\Support\StaffAccounts;
use App\Tests\Support\SwitchableTransportFactory;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\TestWith;
use Symfony\Component\BrowserKit\Cookie;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Component\Uid\Uuid;
use Symfony\Contracts\HttpClient\ResponseInterface;

/**
 * Two persons of one customer (#2860; plan 31, section 25, AK-31-34, AK-31-35, AK-31-42): every step on an account has to know already which of the two it means. Carla has an active
 * account, Bruno stands beside her as the younger or as the older one, who is the main person then. A step that asks for
 * "the account of the customer" finds the wrong one in one of the two orders.
 */
#[Group('critical')]
final class SecondPersonTest extends ApiTestCase
{
    use CustomerAccounts;
    use CustomerLinks;
    use CustomerRegistrations;
    use SampleRows;
    use StaffAccounts;

    private const string CARLA = 'carla@example.org';

    private const string BRUNO = 'bruno@example.org';

    private const string OTHER_PASSWORD = 'another horse battery staple';

    private const string SESSION = '__Host-bx_customer';

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    private Client $client;

    private MutableClock $clock;

    private AccountErasureRecorder $ledger;

    #[\Override]
    protected function setUp(): void
    {
        $this->client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $this->client->disableReboot();
        $this->clock = new MutableClock();
        $this->ledger = new AccountErasureRecorder();
        self::getContainer()->set(Clock::class, $this->clock);
        self::getContainer()->set(PasswordHasher::class, new SpyPasswordHasher());
        self::getContainer()->set(AccountErasureLedger::class, $this->ledger);
        self::getContainer()->get(SettingsSeeder::class)->seed();
        self::getContainer()->set(CustomerAccountPages::class, new CustomerAccountPages(true));
        self::customerAreaOn();
        self::registrationMode('open');
    }

    /** AK-31-42: from the address to the person, never to "the account of the customer". */
    #[TestWith([false], 'the younger one')]
    #[TestWith([true], 'the older one')]
    public function testTheConsoleGivesThePasswordToThePersonOfTheAddress(bool $first): void
    {
        [$carla, $bruno] = $this->two(null, $first);
        $before = $this->account($carla);

        $granted = self::grantAccount(self::BRUNO, self::OTHER_PASSWORD);
        self::assertSame($before, $this->account($carla), 'The password of the colleague stays.');
        self::assertSame([1, '{"status":"unknown_customer"}'], $granted);
        self::assertSame([$carla['account']], self::db()->fetchFirstColumn('SELECT id FROM customer_account'));
        self::assertSame(1, $this->revision($carla));

        // Updating an existing credential remains possible after another person joins.
        self::accountOf($bruno['person'], 'active');
        self::assertSame([0, '{"status":"updated"}'], self::grantAccount(self::BRUNO, self::OTHER_PASSWORD));
        self::assertSame($before, $this->account($carla));

        self::assertSame(200, self::customerSignIn($this->client, self::CARLA)->getStatusCode(), 'With the password of before.');
        self::assertSame(401, self::customerSignIn($this->client, self::CARLA, self::OTHER_PASSWORD)->getStatusCode());
        self::assertSame(200, self::customerSignIn($this->client, self::BRUNO, self::OTHER_PASSWORD)->getStatusCode());
        self::assertSame($bruno['person'], self::db()->fetchOne('SELECT person_id FROM customer_account WHERE id <> ?', [$carla['account']]));
    }

    /**
     * AK-31-42, R-31-129: each person brings the registrations of an own address along, in the deletion and in a replay.
     *
     * @param 'active'|null $account
     */
    #[TestWith([null, false], 'two guests')]
    #[TestWith([null, true], 'two guests, the other one first')]
    #[TestWith(['active', false], 'the younger one has an account')]
    #[TestWith(['active', true], 'the older one has an account')]
    public function testADeletedCustomerTakesTheRegistrationsOfEveryPersonAlong(?string $account, bool $first): void
    {
        $tokens = [];

        foreach ([self::CARLA, self::BRUNO, 'other@example.org'] as $i => $address) {
            self::customerRegister($this->client, $address, from: '198.51.100.' . (20 + $i));
            $tokens[$address] = self::tokenOf(self::mailsOf('account-confirm')[$i]);
        }
        $own = self::db()->fetchFirstColumn("SELECT id FROM customer_registration WHERE email <> 'other@example.org'");
        $carla = self::customerWith(self::CARLA, null, 'trash');
        $bruno = self::personBeside($carla['customer'], self::BRUNO, $account, $first);
        $backup = $this->registrations();
        $this->operator();
        self::assertSame(204, $this->send('DELETE', $carla['customer'], ['version' => 1])->getStatusCode());

        $dead = function (string $when) use ($tokens): void {
            self::assertSame(['other@example.org'], self::db()->fetchFirstColumn('SELECT email FROM customer_registration'), $when);

            foreach ([self::CARLA, self::BRUNO] as $address) {
                self::assertSame([410, 410], [self::customerConfirmCheck($this->client, $tokens[$address])->getStatusCode(), self::customerConfirm($this->client, $tokens[$address])->getStatusCode()], $address . ' ' . $when);
            }
        };
        $dead('after the deletion');
        self::assertEqualsCanonicalizing([$carla['customer'], $carla['person'], $bruno['person'], ...$own], $this->ledger->recorded);

        // A backup of before brings the registrations back, without their customer.
        foreach ($backup as $row) {
            self::db()->executeStatement('DELETE FROM customer_registration WHERE id = ?', [$row['id']]);
            self::db()->insert('customer_registration', $row);
        }
        $this->ledger->ids = $this->ledger->recorded;
        self::getContainer()->get(ReplayAccountErasures::class)('ledger');
        $dead('after the replay');
    }

    /** AK-31-35, R-31-126: each signs in with an own address and password, and what ends one leaves the other signed in. */
    #[DataProvider('endsOfOne')]
    public function testWhatEndsTheAccessOfOnePersonLeavesTheOtherSignedIn(string $end, bool $first): void
    {
        [$carla, $bruno] = $this->two('active', $first);
        self::db()->executeStatement('UPDATE customer_account SET password_hash = ? WHERE id = ?', ['hash-of:' . self::OTHER_PASSWORD, $bruno['account']]);
        self::assertSame(401, self::customerSignIn($this->client, self::BRUNO)->getStatusCode(), 'The password of the colleague.');
        $links = [self::linkOf((string) $carla['account'], LinkPurpose::Reset), self::linkOf((string) $bruno['account'], LinkPurpose::Reset)];
        $carlas = $this->signedIn(self::CARLA);
        $brunos = $this->signedIn(self::BRUNO, self::OTHER_PASSWORD);
        $before = $this->account($carla);

        self::assertSame([self::CARLA, 'Carla Customer', 1], [$this->me($carlas)['email'], $this->me($carlas)['displayName'], $this->devices($carla)]);
        self::assertSame([self::BRUNO, 'Bruno Beside', 1], [$this->me($brunos)['email'], $this->me($brunos)['displayName'], $this->devices($bruno)]);
        self::assertSame([$this->me($carlas)['customer'], 'Beside Ltd'], [$this->me($brunos)['customer'], $this->me($brunos)['customer']['companyName'] ?? null], 'One customer.');

        $this->end($end, $bruno, $brunos);

        self::assertSame(self::CARLA, $this->me($carlas)['email']);
        self::assertSame([$before, 1, ['reset']], [array_replace($this->account($carla), ['last_login_at' => $before['last_login_at']]), $this->devices($carla), self::openLinks((string) $carla['account'])]);
        self::assertSame(204, self::customerResetCheck($this->client, $links[0])->getStatusCode());
        self::assertSame(410, self::customerResetCheck($this->client, $links[1])->getStatusCode());
        self::assertSame(401, $this->with($brunos)->request('GET', '/api/customer/me')->getStatusCode());
    }

    /** @return iterable<string, array{string, bool}> */
    public static function endsOfOne(): iterable
    {
        foreach (['deactivate', 'end-sessions', 'close', 'reset', 'delete'] as $end) {
            foreach ([false, true] as $first) {
                yield $end . ' for the ' . ($first ? 'older' : 'younger') . ' one' => [$end, $first];
            }
        }
    }

    /** R-31-103, R-31-126: the trash is the customer's, so it ends the access of both, and the way back revives nothing. */
    #[TestWith([false])]
    #[TestWith([true])]
    public function testTheTrashOfTheCustomerEndsTheAccessOfEveryPerson(bool $first): void
    {
        [$carla, $bruno] = $this->two('active', $first);
        $links = [self::linkOf((string) $carla['account'], LinkPurpose::Reset), self::linkOf((string) $bruno['account'], LinkPurpose::Reset)];
        $sessions = [$this->signedIn(self::CARLA), $this->signedIn(self::BRUNO)];
        $this->operator();
        self::assertSame(200, $this->send('POST', $carla['customer'] . '/trash', ['version' => 1])->getStatusCode());
        $over = function () use ($carla, $bruno, $links, $sessions): void {
            foreach ([$carla, $bruno] as $i => $person) {
                self::assertSame([0, []], [$this->devices($person), self::openLinks((string) $person['account'])]);
                self::assertSame(410, self::customerResetCheck($this->client, $links[$i])->getStatusCode());
                self::assertSame(401, $this->with($sessions[$i])->request('GET', '/api/customer/me')->getStatusCode());
            }
        };
        $over();
        self::assertSame([401, 401], [self::customerSignIn($this->client, self::CARLA)->getStatusCode(), self::customerSignIn($this->client, self::BRUNO)->getStatusCode()]);
        // Nobody registers for the address of one of them meanwhile.
        self::customerRegister($this->client, self::BRUNO);
        self::assertSame([1, 0], [\count(self::mailsOf('account-closed')), (int) self::db()->fetchOne('SELECT COUNT(*) FROM customer_registration')]);

        $this->operator();
        self::assertSame(200, $this->send('POST', $carla['customer'] . '/restore', ['version' => 2])->getStatusCode());
        $over();
        self::assertSame([200, 200], [self::customerSignIn($this->client, self::CARLA)->getStatusCode(), self::customerSignIn($this->client, self::BRUNO)->getStatusCode()]);
    }

    /** R-31-138: a bulk action names customers and means every account of each, in one step and with one revision. */
    public function testABulkActionMeansEveryAccountOfTheCustomer(): void
    {
        [$carla, $bruno] = $this->two('invited');
        self::personBeside($carla['customer'], 'guest@example.org');
        $this->operator();
        $row = fn (string $action, int $version, array $more = []): array => self::staffPost($this->client, 'bulk/' . $action, ['items' => [['id' => $carla['customer'], 'version' => $version]], ...$more])->toArray()['results'][0];
        self::assertSame('ok', $row('deactivate', 1)['status']);
        self::assertSame([['deactivated', 'active'], ['deactivated', 'invited'], 2], [$this->state($carla), $this->state($bruno), $this->revision($carla)]);
        self::assertSame('deactivated', $row('deactivate', 2)['code']);

        self::assertSame('ok', $row('reactivate', 2, ['notify' => true])['status']);
        self::assertSame([['active', null], ['invited', null], 3], [$this->state($carla), $this->state($bruno), $this->revision($carla)]);
        self::assertSame([$carla['account']], array_map(static fn (\App\Core\Mail\Domain\MailIntent $mail): ?string => $mail->accountOwnerId, self::mailsOf('account-reactivated')), 'Only who can sign in hears of it.');
        self::assertSame('not_deactivated', $row('reactivate', 3)['code']);
        // Only a notice that went out holds back the next one.
        self::getContainer()->get(SwitchableTransportFactory::class)->use(new RecordingTransport());
        self::assertSame(['accepted', null], self::deliver(self::mailsOf('account-reactivated')[0]));

        // One of the two is shut already: the other one still is something to do, and somebody who was told waits for both.
        self::assertSame(200, self::staffPost($this->client, $carla['customer'] . '/persons/' . $bruno['person'] . '/deactivate', ['version' => 3])->getStatusCode());
        self::assertSame('ok', $row('deactivate', 4)['status']);
        self::assertSame(['notified', 5], [$row('reactivate', 5, ['notify' => true])['code'], $this->revision($carla)]);
        self::assertSame([['deactivated', 'active'], ['deactivated', 'invited']], [$this->state($carla), $this->state($bruno)], 'All of them or none.');
    }

    /** R-31-138: a person of another customer is unknown in the path of this one, and nothing changes. */
    public function testAPathWithAPersonOfAnotherCustomerIsUnknown(): void
    {
        [$carla, $bruno] = $this->two('invited');
        $other = self::customerWith('other@example.org');
        $shut = self::customerWith('shut@example.org', 'deactivated');
        $guest = self::customerWith('guest@example.org', null);
        $this->operator();
        $before = self::everything();

        foreach (['deactivate' => $carla, 'reactivate' => $shut, 'end-sessions' => $carla, 'invite' => $guest, 'invite/resend' => $bruno] as $action => $person) {
            $refused = self::staffPost($this->client, $other['customer'] . '/persons/' . $person['person'] . '/' . $action, 'end-sessions' === $action ? [] : ['version' => 1]);
            self::assertSame(404, $refused->getStatusCode(), $action);
        }
        self::assertSame($before, self::everything());
    }

    /** A second person blocks invitations. Existing accounts, devices and links stay untouched. */
    #[TestWith([false])]
    #[TestWith([true])]
    public function testAColleagueCannotBeInvitedBesideAnAccount(bool $first): void
    {
        [$carla, $bruno] = $this->two(null, $first);
        self::linkOf((string) $carla['account'], LinkPurpose::Reset);
        $carlas = $this->signedIn(self::CARLA);
        $before = $this->account($carla);
        $path = $carla['customer'] . '/persons/' . $bruno['person'];
        $this->operator();
        $taken = self::staffPost($this->client, $carla['customer'] . '/persons/' . $carla['person'] . '/invite', ['version' => 1]);
        self::assertSame([409, [['field' => 'email', 'code' => 'has_account']]], [$taken->getStatusCode(), $taken->toArray(false)['violations']], 'Only who has an account.');
        self::assertSame(409, self::staffPost($this->client, $path . '/invite', ['version' => 1, 'share' => true])->getStatusCode());
        self::assertSame([1, [], [$carla['account']]], [$this->revision($carla), self::mailsOf('account-invitation'), self::db()->fetchFirstColumn('SELECT id FROM customer_account')]);

        // Staff invite the only contact of another company. A colleague appears before redemption.
        $sole = self::customerWith('sole@example.org', null);
        self::db()->update('customer', ['kind' => 'company', 'company_name' => 'Only Ltd'], ['id' => $sole['customer']]);
        $path = $sole['customer'] . '/persons/' . $sole['person'];
        self::assertSame(200, self::staffPost($this->client, $path . '/invite', ['version' => 1])->getStatusCode());
        $this->clock->advance(900);
        self::assertSame(202, self::staffPost($this->client, $path . '/invite/resend', ['version' => 2])->getStatusCode());
        [$older, $newer] = array_map(self::tokenOf(...), self::mailsOf('account-invitation'));
        self::assertSame(410, self::invitationCheck($this->client, $older)->getStatusCode());
        $other = self::personBeside($sole['customer'], 'third@example.org', null, $first);
        $this->clock->advance(900);
        self::assertSame(409, self::staffPost($this->client, $path . '/invite/resend', ['version' => 3])->getStatusCode());
        self::assertSame(410, self::invitationCheck($this->client, $newer)->getStatusCode());
        self::assertSame(410, self::invitationAccept($this->client, $newer)->getStatusCode());
        self::assertSame([3, 2], [$this->revision($sole), \count(self::mailsOf('account-invitation'))]);

        self::db()->update('customer', ['main_person_id' => $sole['person']], ['id' => $sole['customer']]);
        self::db()->delete('customer_person', ['id' => $other['person']]);
        self::assertSame(204, self::invitationAccept($this->client, $newer)->getStatusCode());
        $this->signedIn('sole@example.org', self::NEW_CUSTOMER_PASSWORD);

        self::assertSame([null, null, '2031-03-04 10:30:00'], array_map(static fn (array $person): mixed => self::db()->fetchOne('SELECT verified_at FROM customer_person WHERE id = ?', [$person['person']]), [$carla, $bruno, $sole]));
        self::assertSame([$before, 1, ['reset']], [$this->account($carla), $this->devices($carla), self::openLinks((string) $carla['account'])]);
        self::assertSame(self::CARLA, $this->me($carlas)['email']);
    }

    #[TestWith([false])]
    #[TestWith([true])]
    public function testAReplacementCannotReadTheFormerHoldersBook(bool $replay): void
    {
        [$carla, $bruno] = $this->two(null, $replay);
        $id = $carla['customer'];
        self::sample(self::db(), 'customer_address', ['customer_id' => $id, 'source' => 'customer', 'postal' => '{"street":"privatecanary","city":"Berlin","country":"DE"}']);
        $this->operator();
        $row = $this->client->request('GET', '/api/admin/customer-records?q=carla&status=account')->toArray()['items'][0];
        self::assertSame($carla['person'], ($row['accountHolder'] ?? $row['mainPerson'])['id']);

        if ($replay) {
            self::assertSame([$bruno['person'], null, $carla['person'], 'active'], [$row['mainPerson']['id'], $row['mainPerson']['account'], $row['accountHolder']['id'], $row['accountHolder']['account']]);
            self::assertTrue(self::getContainer()->get(\App\Core\Customers\Application\Person\ManagePeople::class)->eraseReplayed($carla['person']));
        } else {
            self::assertSame(204, $this->send('DELETE', $id . '/persons/' . $carla['person'], ['version' => 1])->getStatusCode());
        }
        self::assertSame('staff', self::db()->fetchOne('SELECT source FROM customer_address WHERE customer_id = ?', [$id]));
        self::assertSame(200, self::staffPost($this->client, $id . '/persons/' . $bruno['person'] . '/invite', ['version' => $this->revision($bruno)])->getStatusCode());
        self::assertSame(204, self::invitationAccept($this->client, self::tokenOf(self::mailsOf('account-invitation')[0]))->getStatusCode());
        $session = $this->signedIn(self::BRUNO, self::NEW_CUSTOMER_PASSWORD);

        foreach (['addresses', 'export', 'me'] as $path) {
            self::assertStringNotContainsString('privatecanary', $this->with($session)->request('GET', '/api/customer/' . $path)->getContent());
        }
    }

    public function testAnInvitationCannotReviveAfterStaffAddAndRemoveAColleague(): void
    {
        $sole = self::customerWith(self::CARLA, null);
        self::db()->update('customer', ['kind' => 'company', 'company_name' => 'Workshop'], ['id' => $sole['customer']]);
        $this->operator();
        $path = $sole['customer'] . '/persons/' . $sole['person'];
        self::assertSame(200, self::staffPost($this->client, $path . '/invite', ['version' => 1])->getStatusCode());
        $token = self::tokenOf(self::mailsOf('account-invitation')[0]);
        $url = '/api/admin/customer-records/' . $sole['customer'] . '/persons';
        $options = ['headers' => ['Origin' => self::SITE]];
        $added = $this->client->request('POST', $url, ['json' => ['version' => 2, 'lastName' => 'New']] + $options)->toArray();
        self::assertSame(204, $this->client->request('DELETE', $url . '/' . $added['id'], ['json' => ['version' => 3]] + $options)->getStatusCode());
        self::assertSame(410, self::invitationAccept($this->client, $token)->getStatusCode());
        self::assertSame(4, $this->revision($sole));
    }

    /** #2860, attack of the accounts, 1: a corrected address ends the invitation of that person and nothing of a colleague. */
    public function testACorrectedAddressEndsNothingOfAColleague(): void
    {
        [$carla, $bruno] = $this->two('invited', true);
        $links = [self::linkOf((string) $carla['account'], LinkPurpose::Reset), self::linkOf((string) $bruno['account'], LinkPurpose::Invite)];
        $carlas = $this->signedIn(self::CARLA);
        $before = $this->account($carla);
        $this->operator();
        $corrected = $this->send('PATCH', $carla['customer'], ['version' => 1, 'mainPerson' => ['email' => 'right@example.org']]);
        self::assertSame(200, $corrected->getStatusCode(), $corrected->getContent(false));

        self::assertSame(['right@example.org', self::CARLA], array_map(static fn (array $person): mixed => self::db()->fetchOne('SELECT email FROM customer_person WHERE id = ?', [$person['person']]), [$bruno, $carla]));
        self::assertSame(410, self::invitationCheck($this->client, $links[1])->getStatusCode());
        self::assertSame(204, self::customerResetCheck($this->client, $links[0])->getStatusCode());
        self::assertSame([$before, 1, self::CARLA], [$this->account($carla), $this->devices($carla), $this->me($carlas)['email']]);
    }

    /** #2860, attack of the accounts, 2: a colleague is somebody else; asked for their address the answer is the one for every held one. */
    public function testTheAddressOfAColleagueIsTaken(): void
    {
        [$carla, $bruno] = $this->two('active');
        $this->signedIn(self::CARLA);
        $ask = function (string $address): array {
            $answer = $this->client->request('POST', '/api/customer/email', ['headers' => ['Origin' => self::SITE, 'Content-Type' => 'application/json'], 'json' => ['newEmail' => $address, 'password' => self::CUSTOMER_PASSWORD]]);
            $headers = array_diff_key($answer->getHeaders(false), ['date' => 1, 'expires' => 1, 'set-cookie' => 1]);
            ksort($headers);

            return [$answer->getStatusCode(), $answer->getContent(false), $headers];
        };
        $free = $ask('free@example.org');
        self::assertSame([202, ''], [$free[0], $free[1]]);
        self::assertSame($free, $ask(self::BRUNO), 'Nobody learns whose address it is.');

        self::assertSame([$bruno['account']], self::db()->fetchFirstColumn("SELECT r.user_id FROM reset_mail_record r JOIN mail_intent m ON m.record_id = r.id WHERE m.occasion = 'account-exists'"), 'The colleague hears that somebody asked.');
        self::assertSame(self::BRUNO, self::db()->fetchOne("SELECT address FROM mail_intent WHERE occasion = 'account-exists'"));
        self::assertSame(['free@example.org'], self::db()->fetchFirstColumn("SELECT address FROM mail_intent WHERE occasion = 'account-email-change'"));
        self::assertNull(self::db()->fetchOne('SELECT new_email FROM invitation WHERE revoked_at IS NULL AND user_id = ?', [$carla['account']]), 'The link that stands leads nowhere.');
    }

    /**
     * R-31-50, R-31-125: a guest registers while alone, and a colleague is entered before the link is used. The link leads
     * nobody in then, its waiting mail stays, and nothing is stored; only after conversion to private is the person eligible again.
     */
    #[TestWith([false])]
    #[TestWith([true])]
    public function testALinkOfAGuestWhoGotAColleagueLeadsNobodyIn(bool $first): void
    {
        $carla = self::customerWith(self::CARLA, null);
        self::customerRegister($this->client, self::CARLA);
        $mail = self::mailsOf('account-confirm')[0];
        $token = self::tokenOf($mail);
        self::assertSame(200, self::customerConfirmCheck($this->client, $token)->getStatusCode());
        $bruno = self::personBeside($carla['customer'], self::BRUNO, null, $first);
        $before = self::everything();
        $transport = new RecordingTransport();
        self::getContainer()->get(SwitchableTransportFactory::class)->use($transport);

        foreach ([self::customerConfirmCheck($this->client, $token), self::customerConfirm($this->client, $token)] as $refused) {
            self::assertSame([410, 'link_invalid'], [$refused->getStatusCode(), $refused->toArray(false)['code']]);
        }
        self::assertSame($before, self::everything());
        self::assertSame(['cancelled', 'registration_others'], self::deliver($mail));
        self::assertCount(0, $transport->accepted);

        self::db()->executeStatement('UPDATE customer SET main_person_id = ? WHERE id = ?', [$carla['person'], $carla['customer']]);
        self::db()->executeStatement('DELETE FROM customer_person WHERE id = ?', [$bruno['person']]);
        self::assertSame(410, self::customerConfirmCheck($this->client, $token)->getStatusCode());
        self::assertSame(410, self::customerConfirm($this->client, $token)->getStatusCode());
        self::assertSame([], self::db()->fetchFirstColumn('SELECT person_id FROM customer_account'));
        self::db()->update('customer', ['kind' => 'person', 'company_name' => null], ['id' => $carla['customer']]);
        self::assertSame(204, self::customerConfirm($this->client, $token)->getStatusCode());
        self::assertSame($carla['person'], self::db()->fetchOne('SELECT person_id FROM customer_account'));
    }

    /** R-31-124, R-31-125: the notice to a guest beside others belongs to that person, so an erasure of the person finds it. */
    public function testTheNoticeToAGuestBesideOthersBelongsToThePerson(): void
    {
        [, $bruno] = $this->two(null);
        self::assertSame(202, self::customerRegister($this->client, self::BRUNO, ['firstName' => 'Stranger'])->getStatusCode());
        $notice = self::mailsOf('account-closed')[0];
        self::assertSame([[$bruno['person'], 'person']], self::db()->fetchAllNumeric('SELECT user_id, entry FROM reset_mail_record WHERE id = ?', [$notice->recordId]));
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM customer_registration'));
        self::assertStringNotContainsString('Stranger', (string) json_encode($notice->payload()));
    }

    /** R-31-127: a person of a company who closes the account loses it with its traces, and nothing else goes. */
    #[TestWith([false])]
    #[TestWith([true])]
    public function testAPersonOfACompanyClosesTheirAccountOnly(bool $first): void
    {
        [$carla, $bruno] = $this->two('active', $first);
        self::sample(self::db(), 'customer_address', ['customer_id' => $carla['customer'], 'source' => 'customer']);
        self::customerForgot($this->client, self::BRUNO);
        self::handleResetRequests();
        self::assertCount(1, self::mailsOf('password-reset'));
        $brunos = $this->signedIn(self::BRUNO);
        $kept = fn (): array => [self::db()->fetchAllAssociative('SELECT * FROM customer_person ORDER BY id'), self::db()->fetchAllAssociative('SELECT * FROM customer_address'), $this->account($carla), self::db()->fetchOne('SELECT status FROM customer')];
        $before = $kept();
        self::assertSame(204, $this->close($brunos)->getStatusCode());

        self::assertSame($before, $kept());
        self::assertSame([2, 0, 0, []], [$this->revision($carla), (int) self::db()->fetchOne('SELECT COUNT(*) FROM customer_account WHERE id = ?', [$bruno['account']]), $this->devices($bruno), self::openLinks((string) $bruno['account'])]);
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM password_reset_request WHERE user_id = ?', [$bruno['account']]), 'Not even a used one stays.');
        self::assertSame(['account-closed'], self::db()->fetchFirstColumn('SELECT occasion FROM mail_intent WHERE address = ?', [self::BRUNO]), 'The mails of the account are gone, the confirmation is on its way.');
        self::assertSame($bruno['person'], self::mailsOf('account-closed')[0]->accountOwnerId, 'It belongs to the person, because the account is gone.');
        self::assertSame(401, self::customerSignIn($this->client, self::BRUNO)->getStatusCode());

        // Closing does not enable another invitation beside a colleague.
        $this->operator();
        self::assertSame(409, self::staffPost($this->client, $carla['customer'] . '/persons/' . $bruno['person'] . '/invite', ['version' => 2])->getStatusCode());
        self::assertSame([$carla['account']], self::db()->fetchFirstColumn('SELECT id FROM customer_account'));
    }

    /** @param array<mixed> $options */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new PersonKernel('test', true);
    }

    /**
     * Carla with an active account and Bruno beside her.
     *
     * @param 'invited'|'active'|null $account of Bruno
     * @param bool                    $first   Bruno is the older one and the main person
     *
     * @return array{array{customer: string, person: string, account: ?string}, array{customer: string, person: string, account: ?string}}
     */
    private function two(?string $account, bool $first = false): array
    {
        $carla = self::customerWith(self::CARLA);

        return [$carla, self::personBeside($carla['customer'], self::BRUNO, $account, $first)];
    }

    /**
     * What ends the access of the signed-in person.
     *
     * @param array{customer: string, person: string, account: ?string} $person
     */
    private function end(string $end, array $person, Cookie $session): void
    {
        $path = $person['customer'] . '/persons/' . $person['person'];

        if ('close' === $end) {
            self::assertSame(204, $this->close($session, self::OTHER_PASSWORD)->getStatusCode());

            return;
        }

        if ('reset' === $end) {
            self::assertSame(204, self::customerReset($this->client, self::linkOf((string) $person['account'], LinkPurpose::Reset))->getStatusCode());

            return;
        }
        $this->operator();
        $done = match ($end) {
            'delete'       => $this->send('DELETE', $path, ['version' => 1]),
            'end-sessions' => $this->send('POST', $path . '/end-sessions', []),
            default        => $this->send('POST', $path . '/' . $end, ['version' => 1]),
        };
        self::assertLessThan(300, $done->getStatusCode());
    }

    private function close(Cookie $session, string $password = self::CUSTOMER_PASSWORD): ResponseInterface
    {
        return $this->with($session)->request('POST', '/api/customer/close', ['headers' => ['Origin' => self::SITE, 'Content-Type' => 'application/json'], 'json' => ['password' => $password]]);
    }

    /** The administration signs in, in the same browser. */
    private function operator(): void
    {
        self::signInAs($this->client, self::staff(Uuid::v7()->toRfc4122() . '@example.org'));
    }

    /** @param array<string, mixed> $body */
    private function send(string $method, string $path, array $body): ResponseInterface
    {
        return $this->client->request($method, self::ADMIN_CUSTOMERS . $path, ['headers' => ['Origin' => self::SITE, 'Content-Type' => 'PATCH' === $method ? 'application/merge-patch+json' : 'application/json'], 'body' => json_encode((object) $body, \JSON_THROW_ON_ERROR)]);
    }

    private function signedIn(string $email, string $password = self::CUSTOMER_PASSWORD): Cookie
    {
        $jar = $this->client->getKernelBrowser()->getCookieJar();
        $jar->clear();
        self::assertSame(200, self::customerSignIn($this->client, $email, $password)->getStatusCode());

        return clone ($jar->get(self::SESSION, '/', 'localhost') ?? throw new \LogicException('A signed-in person has a session cookie.'));
    }

    /** The browser of this session and of no other. */
    private function with(Cookie $session): Client
    {
        $jar = $this->client->getKernelBrowser()->getCookieJar();
        $jar->clear();
        $jar->set($session);

        return $this->client;
    }

    /** @return array<string, mixed> */
    private function me(Cookie $session): array
    {
        return $this->with($session)->request('GET', '/api/customer/me')->toArray();
    }

    /**
     * @param array{customer: string, person: string, account: ?string} $person
     *
     * @return array<string, mixed>
     */
    private function account(array $person): array
    {
        $row = self::db()->fetchAssociative('SELECT * FROM customer_account WHERE id = ?', [$person['account']]);

        return false === $row ? [] : $row;
    }

    /**
     * @param array{customer: string, person: string, account: ?string} $person
     *
     * @return array{mixed, mixed}
     */
    private function state(array $person): array
    {
        return [$this->account($person)['status'], $this->account($person)['deactivated_from']];
    }

    /** @param array{customer: string, person: string, account: ?string} $person */
    private function devices(array $person): int
    {
        return (int) self::db()->fetchOne('SELECT COUNT(*) FROM remember_device WHERE user_id = ?', [$person['account']]);
    }

    /** @param array{customer: string, person: string, account: ?string} $person */
    private function revision(array $person): int
    {
        return (int) self::db()->fetchOne('SELECT revision FROM customer WHERE id = ?', [$person['customer']]);
    }

    /** @return list<array<string, mixed>> */
    private function registrations(): array
    {
        return self::db()->fetchAllAssociative('SELECT * FROM customer_registration');
    }
}
