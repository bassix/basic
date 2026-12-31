<?php

declare(strict_types=1);

namespace App\Tests\Functional\CustomerAccount;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Identity\Domain\Profile;
use App\Core\Mail\Application\MailIntents;
use App\Core\Mail\Application\MailSuppressions;
use App\Core\Mail\Infrastructure\Mime\MailMessageBuilder;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\CustomerAccountPages;
use App\Core\Shared\Application\ModuleStates;
use App\Core\Shared\Module\ModuleRegistry;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\CustomerAccounts;
use App\Tests\Support\CustomerLinks;
use App\Tests\Support\CustomerRegistrations;
use App\Tests\Support\MutableClock;
use App\Tests\Support\PersonKernel;
use App\Tests\Support\RecordingTransport;
use App\Tests\Support\SampleRows;
use App\Tests\Support\SpyPasswordHasher;
use App\Tests\Support\StaffAccounts;
use App\Tests\Support\StreamContents;
use App\Tests\Support\SwitchableTransportFactory;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Component\Uid\Uuid;
use Symfony\Contracts\HttpClient\ResponseInterface;

/**
 * Staff invite a customer to an account (#2513; plan 31, 6.3 and 8.2; R-31-05, R-31-44, R-31-49, R-31-73, AK-31-31): who
 * can be invited, what is shared by it, and what a refused step leaves behind.
 */
#[Group('critical')]
final class CustomerInvitationTest extends ApiTestCase
{
    use CustomerAccounts;
    use CustomerLinks;
    use CustomerRegistrations;
    use SampleRows;
    use StaffAccounts;

    private const string ADDRESS = 'mara@example.org';

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    private Client $client;

    private MutableClock $clock;

    #[\Override]
    protected function setUp(): void
    {
        $this->client = self::createClient([], ['headers' => ['Accept' => 'application/json']]);
        $this->client->disableReboot();
        $this->clock = new MutableClock();
        self::getContainer()->set(Clock::class, $this->clock);
        self::getContainer()->set(PasswordHasher::class, new SpyPasswordHasher());
        self::getContainer()->get(SettingsSeeder::class)->seed();
        self::getContainer()->set(CustomerAccountPages::class, new CustomerAccountPages(true));
        self::customerAreaOn();
        // The default: nobody registers alone, staff invite.
        self::registrationMode('invitation');
        self::signInAs($this->client, self::staff('operator@example.org'));
    }

    public function testStaffInviteSomebodyNobodyHasEnteredYet(): void
    {
        self::assertTrue($this->client->request('GET', '/api/admin/customers')->toArray()['customerAccountPages']);
        $response = self::staffPost($this->client, 'invitations', ['mainPerson' => ['email' => ' Mara@Example.org ', 'firstName' => 'Mara', 'lastName' => 'Beispiel', 'locale' => 'de']]);
        self::assertSame(201, $response->getStatusCode());
        self::assertStringContainsString('no-store', $response->getHeaders()['cache-control'][0]);
        ['id' => $id, 'version' => $version] = $response->toArray();
        self::assertSame(['id', 'version'], array_keys($response->toArray()));

        $customer = (array) self::db()->fetchAssociative('SELECT * FROM customer');
        $person = (array) self::db()->fetchAssociative('SELECT * FROM customer_person');
        self::assertSame([$id, 'person', null, null, 'staff', null, 'active', $version, $person['id']], [$customer['id'], $customer['kind'], $customer['company_name'], $customer['vat_id'], $customer['source'], $customer['shared_at'], $customer['status'], (int) $customer['revision'], $customer['main_person_id']]);
        self::assertSame([$id, self::ADDRESS, 'Mara', 'Beispiel', 'de', 'staff', null, null], [$person['customer_id'], $person['email'], $person['first_name'], $person['last_name'], $person['locale'], $person['profile_source'], $person['shared_at'], $person['verified_at']]);
        self::assertNotSame($id, $person['id'], 'R-31-118');
        $account = (array) self::db()->fetchAssociative('SELECT * FROM customer_account');
        self::assertSame([$person['id'], null, 'invited', '2031-03-04 10:00:00', null], [$account['person_id'], $account['password_hash'], $account['status'], $account['invited_at'], $account['confirmed_at']]);

        $mail = self::mailsOf('account-invitation')[0];
        self::assertSame([self::ADDRESS, $account['id']], [self::db()->fetchOne('SELECT address FROM mail_intent'), $mail->accountOwnerId]);
        self::assertStringContainsString('/de/konto/einladung?token=', $this->rendered($mail->id));
        self::assertSame(204, self::invitationCheck($this->client, self::tokenOf($mail))->getStatusCode());

        $detail = $this->client->request('GET', self::ADMIN_CUSTOMERS . $id)->toArray();
        self::assertSame(['invited', '2031-03-04T10:00:00+00:00', $version], [$detail['mainPerson']['account'], $detail['mainPerson']['invitedAt'], $detail['version']]);
    }

    public function testStaffInviteACustomerWithoutAnAccount(): void
    {
        $guest = $this->guest();
        $response = self::staffPost($this->client, self::mainOf($guest) . '/invite', ['version' => 1]);
        self::assertSame([200, ['id' => $guest, 'version' => 2]], [$response->getStatusCode(), $response->toArray()]);
        self::assertSame(['invited', 1], array_values((array) self::db()->fetchAssociative('SELECT a.status, a.security_version FROM customer_account a JOIN customer_person p ON p.id = a.person_id WHERE p.customer_id = ?', [$guest])));
        self::assertCount(1, self::mailsOf('account-invitation'));
    }

    /** R-31-70, R-31-73: what staff typed is seen by the customer only when the invitation says so. */
    #[DataProvider('sharing')]
    public function testWhatStaffEnteredStaysHiddenUnlessTheInvitationSharesIt(string $kind, ?bool $share, bool $visible): void
    {
        $body = null === $share ? [] : ['share' => $share];

        if ('guest' === $kind) {
            self::staffPost($this->client, self::mainOf($this->guest()) . '/invite', ['version' => 1] + $body);
        } else {
            self::staffPost($this->client, 'invitations', ['kind' => 'company', 'companyName' => 'Typed Ltd', 'mainPerson' => ['email' => self::ADDRESS, 'firstName' => 'Stafftyped', 'lastName' => 'Notes']] + $body);
        }
        // A private customer without a name of its own has nothing to share beside the person.
        $shared = ['person' => self::db()->fetchOne('SELECT shared_at FROM customer_person')] + ('guest' === $kind
            ? ['phone' => self::db()->fetchOne('SELECT shared_at FROM customer_contact')]
            : ['company' => self::db()->fetchOne('SELECT shared_at FROM customer')]);
        self::assertSame(array_fill_keys(array_keys($shared), $visible ? '2031-03-04 10:00:00' : null), $shared);
        $mail = self::mailsOf('account-invitation')[0];
        self::assertSame($visible, str_contains($this->rendered($mail->id), 'Stafftyped Notes'), 'The mail greets only with what the customer may see.');
        self::assertSame($visible, str_contains((string) json_encode($mail->payload()), 'Stafftyped'));

        self::assertSame(204, self::invitationAccept($this->client, self::tokenOf($mail))->getStatusCode());
        self::customerSignIn($this->client, self::ADDRESS, self::NEW_CUSTOMER_PASSWORD);
        $me = $this->client->request('GET', '/api/customer/me')->getContent();

        foreach (['Stafftyped', 'Notes', ...('new' === $kind ? ['Typed Ltd'] : [])] as $text) {
            self::assertSame($visible, str_contains($me, $text), $text);
        }
    }

    /** @return iterable<string, array{string, ?bool, bool}> */
    public static function sharing(): iterable
    {
        foreach (['guest', 'new'] as $kind) {
            yield $kind . ', nothing said' => [$kind, null, false];

            yield $kind . ', not shared' => [$kind, false, false];

            yield $kind . ', shared' => [$kind, true, true];
        }
    }

    /** What is visible already keeps its date and its source; nothing is marked as shared that holds nothing. */
    public function testSharingChangesOnlyWhatIsHidden(): void
    {
        $own = (string) self::customerWith('own@example.org', null)['customer'];
        $shared = $this->guest('shared@example.org');
        self::db()->executeStatement("UPDATE customer_person SET shared_at = '2031-03-01 08:00:00' WHERE customer_id = ?", [$shared]);
        $empty = (string) self::customerWith('empty@example.org', null, firstName: null, lastName: null)['customer'];
        self::db()->executeStatement("UPDATE customer_person SET profile_source = 'staff' WHERE customer_id = ?", [$empty]);

        foreach ([$own, $shared, $empty] as $id) {
            self::assertSame(200, self::staffPost($this->client, self::mainOf($id) . '/invite', ['version' => 1, 'share' => true])->getStatusCode());
        }
        self::assertSame(['customer', null], array_values((array) self::db()->fetchAssociative('SELECT profile_source, shared_at FROM customer_person WHERE customer_id = ?', [$own])));
        self::assertSame('2031-03-01 08:00:00', self::db()->fetchOne('SELECT shared_at FROM customer_person WHERE customer_id = ?', [$shared]));
        self::assertNull(self::db()->fetchOne('SELECT shared_at FROM customer_person WHERE customer_id = ?', [$empty]));
    }

    /** R-31-44, AK-31-31: the first account of a customer needs its own permission and a fresh password, a resend does not. */
    public function testAFirstInvitationNeedsItsPermissionAndAFreshPassword(): void
    {
        $guest = $this->guest();
        $invited = self::customerWith('invited@example.org', 'invited')['customer'];
        self::rememberedOnly($this->client);
        $before = self::everything();

        foreach (['invitations' => ['mainPerson' => ['email' => self::ADDRESS]], self::mainOf($guest) . '/invite' => ['version' => 1]] as $action => $body) {
            $refused = self::staffPost($this->client, $action, $body);
            self::assertSame([403, 'password_confirmation_required'], [$refused->getStatusCode(), $refused->toArray(false)['code']], $action);
        }
        self::assertSame($before, self::everything());
        self::assertSame(202, self::staffPost($this->client, self::mainOf($invited) . '/invite/resend', ['version' => 1])->getStatusCode(), 'A resend needs no fresh password.');

        self::signInAs($this->client, self::staff('editor@example.org', profiles: [Profile::Editorial]));
        $before = self::everything();

        foreach (['invitations' => ['mainPerson' => ['email' => self::ADDRESS]], self::mainOf($guest) . '/invite' => ['version' => 1], self::mainOf($invited) . '/invite/resend' => ['version' => 2]] as $action => $body) {
            self::assertSame(403, self::staffPost($this->client, $action, $body)->getStatusCode(), $action);
        }
        self::assertSame($before, self::everything());
        $visitor = self::createClient([], ['headers' => ['Accept' => 'application/json']]);
        self::assertSame(401, self::staffPost($visitor, 'invitations', ['mainPerson' => ['email' => self::ADDRESS]])->getStatusCode());
    }

    /** Every state in which nobody can be invited, on both routes: the answer, and no row and no mail. */
    public function testAnInvitationThatIsNotPossibleStoresNothing(): void
    {
        $guest = $this->guest('guest@example.org');
        $people = ['guest' => $guest];

        foreach (['invited', 'active', 'deactivated'] as $state) {
            $people[$state] = (string) self::customerWith($state . '@example.org', $state)['customer'];
        }
        $people['trash'] = (string) self::customerWith('trash@example.org', null, 'trash')['customer'];
        $people['trash with account'] = (string) self::customerWith('gone@example.org', 'active', 'trash')['customer'];
        $unknown = self::customerWith('later@example.org', 'active');
        self::db()->executeStatement("UPDATE customer_account SET status = 'paused' WHERE id = ?", [$unknown['account']]);
        $people['a state this version does not know'] = (string) $unknown['customer'];
        $before = self::everything();

        foreach ($people as $state => $id) {
            $address = (string) self::db()->fetchOne('SELECT email FROM customer_person WHERE customer_id = ?', [$id]);
            $taken = self::staffPost($this->client, 'invitations', ['mainPerson' => ['email' => $address]]);
            self::assertSame([409, 'customer_exists', $id, str_starts_with($state, 'trash') ? 'trash' : 'customer'], [$taken->getStatusCode(), $taken->toArray(false)['code'], $taken->toArray(false)['customerId'], $taken->toArray(false)['violations'][0]['code']], $state);

            if ('guest' === $state) {
                continue;
            }
            $refused = self::staffPost($this->client, self::mainOf($id) . '/invite', ['version' => 1]);
            self::assertSame(str_starts_with($state, 'trash') ? 404 : 409, $refused->getStatusCode(), $state);
        }
        self::assertSame(404, self::staffPost($this->client, self::mainOf(Uuid::v7()->toRfc4122()) . '/invite', ['version' => 1])->getStatusCode());
        $stale = self::staffPost($this->client, self::mainOf($guest) . '/invite', ['version' => 7]);
        self::assertSame([409, 'version_conflict', 1], [$stale->getStatusCode(), $stale->toArray(false)['code'], $stale->toArray(false)['currentVersion']]);

        foreach ([['version' => 1, 'share' => 'yes'], ['version' => 1, 'person' => true], ['version' => 0], ['share' => true], ['version' => 1, 'sharedAt' => '2031-01-01']] as $body) {
            self::assertSame(422, self::staffPost($this->client, self::mainOf($guest) . '/invite', $body)->getStatusCode(), (string) json_encode($body));
        }

        foreach ([['mainPerson' => ['email' => 'no address']], ['mainPerson' => ['email' => 'x@example.org'], 'status' => 'active'], ['mainPerson' => ['email' => 'x@example.org', 'status' => 'active']], ['mainPerson' => ['email' => 'x@example.org'], 'share' => 1], ['mainPerson' => ['firstName' => 'Mara']], ['email' => 'x@example.org'], ['kind' => 'company', 'mainPerson' => ['email' => 'x@example.org']]] as $body) {
            self::assertSame(422, self::staffPost($this->client, 'invitations', $body)->getStatusCode(), (string) json_encode($body));
        }
        self::assertSame($before, self::everything());
    }

    /** Section 9: `off` refuses every invitation; with one of the two modules off the routes are gone. */
    public function testTheModeAndTheModulesDecideWhetherStaffCanInvite(): void
    {
        $guest = $this->guest();
        $invited = self::customerWith('invited@example.org', 'invited')['customer'];
        $actions = ['invitations' => ['mainPerson' => ['email' => 'new@example.org']], self::mainOf($guest) . '/invite' => ['version' => 1], self::mainOf($invited) . '/invite/resend' => ['version' => 1]];
        self::registrationMode('off');
        $before = self::everything();

        foreach ($actions as $action => $body) {
            $refused = self::staffPost($this->client, $action, $body);
            self::assertSame([409, 'registration_closed'], [$refused->getStatusCode(), $refused->toArray(false)['code']], $action);
        }
        self::registrationMode('open');

        foreach ([ModuleRegistry::CUSTOMER_ACCOUNT, ModuleRegistry::CUSTOMERS] as $module) {
            self::getContainer()->get(ModuleStates::class)->save($module, false);

            foreach ($actions + [self::mainOf($invited) . '/deactivate' => ['version' => 1], self::mainOf($invited) . '/reactivate' => ['version' => 1], 'bulk/deactivate' => ['items' => [['id' => $invited, 'version' => 1]]]] as $action => $body) {
                self::assertSame(404, self::staffPost($this->client, $action, $body)->getStatusCode(), $module . ' off: ' . $action);
            }
        }
        self::assertSame($before, self::everything());
    }

    /** AK-31-31: 202 while the account is invited, 409 otherwise, 404 in the trash. */
    public function testAResendGoesToAnInvitedAccountOnly(): void
    {
        $transport = $this->transport();
        self::staffPost($this->client, 'invitations', ['mainPerson' => ['email' => self::ADDRESS, 'firstName' => 'Stafftyped']]);
        $first = self::mailsOf('account-invitation')[0];
        $id = (string) self::db()->fetchOne('SELECT id FROM customer');
        $this->clock->advance(3600);
        $again = self::staffPost($this->client, self::mainOf($id) . '/invite/resend', ['version' => 2]);
        self::assertSame([202, ['id' => $id, 'version' => 3]], [$again->getStatusCode(), $again->toArray()]);
        self::assertSame(['2031-03-04 11:00:00', 3], [self::db()->fetchOne('SELECT invited_at FROM customer_account'), (int) self::db()->fetchOne('SELECT revision FROM customer')]);
        [, $second] = self::mailsOf('account-invitation');

        // The older link is dead, and its mail does not leave the queue any more.
        self::assertNeutral(self::invitationCheck($this->client, self::tokenOf($first)));
        self::assertSame(['cancelled', 'invitation_ended'], self::deliver($first));
        self::assertSame(['accepted', null], self::deliver($second));
        self::assertCount(1, $transport->accepted);
        self::assertSame(204, self::invitationCheck($this->client, self::tokenOf($second))->getStatusCode());
        // Two clicks on one page send one mail.
        self::assertSame('version_conflict', self::staffPost($this->client, self::mainOf($id) . '/invite/resend', ['version' => 2])->toArray(false)['code']);
        $before = self::everything();

        foreach ([['guest', null, 'active', 409], ['active', 'active', 'active', 409], ['deactivated', 'deactivated', 'active', 409], ['trash', 'invited', 'trash', 404]] as [$name, $account, $status, $expected]) {
            ['customer' => $other, 'person' => $person] = self::customerWith($name . '@example.org', $account, $status);
            $refused = self::staffPost($this->client, self::mainOf($other) . '/invite/resend', ['version' => 1]);
            self::assertSame($expected, $refused->getStatusCode(), $name);
            self::db()->executeStatement('DELETE FROM customer_account WHERE person_id = ?', [$person]);
            self::db()->executeStatement('DELETE FROM customer_person WHERE id = ?', [$person]);
            self::db()->executeStatement('DELETE FROM customer WHERE id = ?', [$other]);
        }
        self::db()->executeStatement("UPDATE customer_account SET status = 'paused'");
        self::assertSame(409, self::staffPost($this->client, self::mainOf($id) . '/invite/resend', ['version' => 3])->getStatusCode(), 'A state this version does not know.');
        self::db()->executeStatement("UPDATE customer_account SET status = 'invited'");
        self::assertSame($before, self::everything());
    }

    /** L-STAFFMAIL: two invitation mails to one account are 15 minutes apart, and staff hear how long it takes. */
    public function testAResendWithinFifteenMinutesSaysWhenItIsPossible(): void
    {
        ['id' => $id, 'version' => $version] = self::staffPost($this->client, 'invitations', ['mainPerson' => ['email' => self::ADDRESS]])->toArray();

        foreach ([0 => '900', 899 => '1'] as $seconds => $left) {
            $this->clock->advance($seconds);
            // The device of the staff member notes its use; from here on the clock stands.
            self::assertSame(200, $this->client->request('GET', '/api/me')->getStatusCode());
            $before = self::everything();
            $refused = self::staffPost($this->client, self::mainOf($id) . '/invite/resend', ['version' => $version]);
            self::assertSame([429, 'rate_limited', [['field' => 'mail', 'code' => 'recent']], [$left]], [$refused->getStatusCode(), $refused->toArray(false)['code'], $refused->toArray(false)['violations'], $refused->getHeaders(false)['retry-after']]);
            self::assertSame($before, self::everything(), 'The link from before lives.');
        }
        $this->clock->advance(1);
        self::assertSame(202, self::staffPost($this->client, self::mainOf($id) . '/invite/resend', ['version' => $version])->getStatusCode());
        // Another customer has a pause of their own, and the first invitation has none.
        self::assertSame(201, self::staffPost($this->client, 'invitations', ['mainPerson' => ['email' => 'other@example.org']])->getStatusCode());
        self::assertSame(200, self::staffPost($this->client, self::mainOf($this->guest('guest@example.org')) . '/invite', ['version' => 1])->getStatusCode());
    }

    /** @return iterable<string, array{string, ?string, bool}> what the mail server does, the state staff read, whether staff can invite again at once */
    public static function deliveries(): iterable
    {
        yield 'the mail waits' => ['waits', 'queued', false];

        yield 'the mail went out' => ['accepts', 'accepted', false];

        yield 'the server refused it' => ['refuses', 'failed', true];

        yield 'the address is blocked' => ['blocked', 'failed', true];

        yield 'no mail is known' => ['forgotten', null, false];
    }

    /** Staff read what became of the invitation, on the page of the customer and in the list, and a failure holds nobody back. */
    #[DataProvider('deliveries')]
    public function testStaffLearnWhatBecameOfTheInvitation(string $server, ?string $state, bool $again): void
    {
        ['id' => $id, 'version' => $version] = self::staffPost($this->client, 'invitations', ['mainPerson' => ['email' => self::ADDRESS]])->toArray();
        $mail = self::mailsOf('account-invitation')[0];

        if ('blocked' === $server) {
            self::db()->insert('mail_suppression', ['id' => Uuid::v7()->toRfc4122(), 'address' => self::ADDRESS, 'reason' => 'hard_bounce', 'status_code' => '5.1.1', 'created_at' => '2031-03-01 10:00:00']);
        }

        if ('forgotten' === $server) {
            self::db()->executeStatement('DELETE FROM mail_event');
            self::db()->executeStatement('DELETE FROM mail_intent');
        } elseif ('waits' !== $server) {
            $this->transport('accepts' === $server ? RecordingTransport::ACCEPT : RecordingTransport::REJECT);
            self::assertSame($state, self::deliverToTheEnd($mail)[0]);
        }
        self::customerWith('active@example.org');
        self::assertSame($state, $this->client->request('GET', self::ADMIN_CUSTOMERS . $id)->toArray()['mainPerson']['invitationDelivery']);
        $rows = $this->client->request('GET', '/api/admin/customers?sort=email&direction=desc')->toArray()['items'];
        self::assertSame([[self::ADDRESS, $state], ['active@example.org', null]], array_map(static fn (array $row): array => [$row['mainPerson']['email'], $row['mainPerson']['invitationDelivery']], $rows));
        $changed = $this->patch($id, ['version' => $version, 'mainPerson' => ['firstName' => 'Rita']])->toArray();
        self::assertSame($state, $changed['mainPerson']['invitationDelivery'], 'The answer to a change is the whole customer.');

        $next = self::staffPost($this->client, self::mainOf($id) . '/invite/resend', ['version' => $changed['version']]);
        self::assertSame($again ? 202 : 429, $next->getStatusCode());

        if ($again) {
            self::assertSame('queued', $this->client->request('GET', self::ADMIN_CUSTOMERS . $id)->toArray()['mainPerson']['invitationDelivery'], 'The newest one counts, also within the same second.');
        }
    }

    /** @return iterable<string, array{'accepts'|'waits'|'refuses', string}> what became of the first mail, and what staff read of it */
    public static function firstMails(): iterable
    {
        yield 'it reached a stranger' => ['accepts', 'accepted'];

        yield 'it still waits' => ['waits', 'queued'];

        yield 'the server refused it' => ['refuses', 'failed'];
    }

    /**
     * R-31-04: staff mistyped the address. They correct it, the link in the wrong mailbox is dead at once, and the invitation
     * goes to the right one without a pause. Once the account was accepted the address belongs to the customer (R-31-05).
     */
    #[DataProvider('firstMails')]
    public function testStaffCorrectTheAddressOfAnInvitation(string $server, string $state): void
    {
        self::registrationMode('open');
        ['id' => $id, 'version' => $version] = self::staffPost($this->client, 'invitations', ['mainPerson' => ['email' => 'wrong@example.org', 'firstName' => 'Rita']])->toArray();
        $first = self::mailsOf('account-invitation')[0];
        $transport = $this->transport('refuses' === $server ? RecordingTransport::REJECT : RecordingTransport::ACCEPT);

        if ('waits' !== $server) {
            self::assertSame($state, self::deliverToTheEnd($first)[0]);
        }
        self::assertSame($state, $this->client->request('GET', self::ADMIN_CUSTOMERS . $id)->toArray()['mainPerson']['invitationDelivery']);
        $this->clock->advance(60);

        // The same address and another field are no correction: the link stays.
        $version = $this->patch($id, ['version' => $version, 'mainPerson' => ['email' => ' Wrong@example.org ', 'firstName' => 'Berta']])->toArray()['version'];
        self::assertSame(204, self::invitationCheck($this->client, self::tokenOf($first))->getStatusCode());

        if ('refuses' === $server) {
            // The bounce report blocks the address.
            self::db()->insert('mail_suppression', ['id' => Uuid::v7()->toRfc4122(), 'address' => 'wrong@example.org', 'reason' => 'hard_bounce', 'status_code' => '5.1.1', 'created_at' => '2031-03-01 10:00:00']);
        }

        $corrected = $this->patch($id, ['version' => $version, 'mainPerson' => ['email' => self::ADDRESS]]);
        self::assertSame(200, $corrected->getStatusCode());
        $customer = $corrected->toArray();
        self::assertSame([self::ADDRESS, 'invited', 'cancelled', $version + 1], [$customer['mainPerson']['email'], $customer['mainPerson']['account'], $customer['mainPerson']['invitationDelivery'], $customer['version']]);
        self::assertNeutral(self::invitationCheck($this->client, self::tokenOf($first)));
        self::assertNeutral(self::invitationAccept($this->client, self::tokenOf($first)));

        if ('refuses' === $server) {
            self::assertMatchesRegularExpression('~^anonymized:[0-9a-f]{64}$~D', (string) self::db()->fetchOne('SELECT address FROM mail_suppression'), 'Nothing connects the person with the wrong address, so the block stays without naming it (#2827).');
            self::assertTrue(self::getContainer()->get(MailSuppressions::class)->isSuppressed('wrong@example.org'));
        }

        if ('waits' === $server) {
            self::assertSame(['cancelled', 'invitation_ended'], self::deliver($first));
            self::assertCount(0, $transport->accepted);
        }
        // Whoever holds the wrong address registers for themselves and gets nothing of this customer.
        self::customerRegister($this->client, 'wrong@example.org');
        self::assertSame(['account-invitation', 'account-confirm'], self::db()->fetchFirstColumn("SELECT occasion FROM mail_intent WHERE address = 'wrong@example.org' ORDER BY created_at"));

        self::signInAs($this->client, self::staff('later@example.org'));
        self::assertSame(202, self::staffPost($this->client, self::mainOf($id) . '/invite/resend', ['version' => $customer['version']])->getStatusCode(), 'Without the 15 minutes.');
        [, $second] = self::mailsOf('account-invitation');
        self::assertSame(self::ADDRESS, self::db()->fetchOne('SELECT address FROM mail_intent WHERE id = ?', [$second->id]));
        self::assertSame(204, self::invitationAccept($this->client, self::tokenOf($second))->getStatusCode());
        self::assertSame([self::ADDRESS, 'active'], array_values((array) self::db()->fetchAssociative('SELECT p.email, a.status FROM customer_person p JOIN customer_account a ON a.person_id = p.id WHERE p.customer_id = ?', [$id])));

        self::signInAs($this->client, self::staff('last@example.org'));
        $late = $this->patch($id, ['version' => (int) self::db()->fetchOne('SELECT revision FROM customer WHERE id = ?', [$id]), 'mainPerson' => ['email' => 'other@example.org']]);
        self::assertSame([422, [['field' => 'email', 'code' => 'has_account']]], [$late->getStatusCode(), $late->toArray(false)['violations']]);
    }

    /** Staff mistyped the address and hit somebody else: the block of that person keeps its name (#2848). */
    public function testACorrectedAddressLeavesTheBlockOfSomebodyElseAlone(): void
    {
        self::staff('colleague@example.org');
        self::sample(self::db(), 'newsletter_subscriber', ['email' => 'reader@example.org', 'status' => 'confirmed']);

        foreach (['colleague@example.org' => true, 'reader@example.org' => true, 'nobody@example.org' => false] as $address => $named) {
            $block = Uuid::v7()->toRfc4122();
            self::db()->insert('mail_suppression', ['id' => $block, 'address' => $address, 'reason' => 'hard_bounce', 'status_code' => '5.1.1', 'created_at' => '2031-03-01 10:00:00']);
            ['id' => $id, 'version' => $version] = self::staffPost($this->client, 'invitations', ['mainPerson' => ['email' => $address]])->toArray();
            self::assertSame(200, $this->patch($id, ['version' => $version, 'mainPerson' => ['email' => 'right.' . $address]])->getStatusCode());
            $kept = (string) self::db()->fetchOne('SELECT address FROM mail_suppression WHERE id = ?', [$block]);
            self::assertSame($named, $address === $kept, $address);
            self::assertTrue(self::getContainer()->get(MailSuppressions::class)->isSuppressed($address));
        }
    }

    /** The new address follows the rules of a customer without an account; a refusal leaves the invitation as it was. */
    public function testACorrectedAddressMayBelongToSomebodyElse(): void
    {
        self::registrationMode('open');
        ['id' => $id, 'version' => $version] = self::staffPost($this->client, 'invitations', ['mainPerson' => ['email' => 'wrong@example.org']])->toArray();
        $link = self::tokenOf(self::mailsOf('account-invitation')[0]);

        foreach (['active' => 'customer', 'trash' => 'trash'] as $state => $code) {
            $holder = self::customerWith($state . '@example.org', 'trash' === $state ? null : $state, 'trash' === $state ? 'trash' : 'active')['customer'];
            $refused = $this->patch($id, ['version' => $version, 'mainPerson' => ['email' => $state . '@example.org']]);
            self::assertSame([409, 'customer_exists', $holder, [['field' => 'email', 'code' => $code]]], [$refused->getStatusCode(), $refused->toArray(false)['code'], $refused->toArray(false)['customerId'], $refused->toArray(false)['violations']]);
        }
        $stale = $this->patch($id, ['version' => $version + 1, 'mainPerson' => ['email' => self::ADDRESS]]);
        self::assertSame([409, 'version_conflict'], [$stale->getStatusCode(), $stale->toArray(false)['code']]);
        self::assertSame(204, self::invitationCheck($this->client, $link)->getStatusCode(), 'Nothing changed.');

        // An address only staff use is nobody's in the customer area.
        self::staff('colleague@example.org');
        $version = $this->patch($id, ['version' => $version, 'mainPerson' => ['email' => 'colleague@example.org']])->toArray()['version'];
        self::assertNeutral(self::invitationCheck($this->client, $link));

        // A registration that waits for the address ends as with every invitation: the account comes from staff now.
        self::customerRegister($this->client, self::ADDRESS);
        $waiting = self::tokenOf(self::mailsOf('account-confirm')[0]);
        self::assertSame(200, self::customerConfirmCheck($this->client, $waiting)->getStatusCode());
        self::signInAs($this->client, self::staff('later@example.org'));
        self::assertSame(200, $this->patch($id, ['version' => $version, 'mainPerson' => ['email' => self::ADDRESS]])->getStatusCode());
        self::assertSame([410, 410], [self::customerConfirmCheck($this->client, $waiting)->getStatusCode(), self::customerConfirm($this->client, $waiting)->getStatusCode()]);
        self::assertSame('invited', self::db()->fetchOne('SELECT a.status FROM customer_account a JOIN customer_person p ON p.id = a.person_id WHERE p.customer_id = ?', [$id]));
    }

    /** Shut and opened again there is no link to use, so the 15 minutes hold nobody back; staff read that it is over. */
    public function testAnInvitationWhoseLinkEndedDoesNotHoldBackTheNextOne(): void
    {
        ['id' => $id, 'version' => $version] = self::staffPost($this->client, 'invitations', ['mainPerson' => ['email' => self::ADDRESS]])->toArray();
        $this->transport();
        self::assertSame('accepted', self::deliver(self::mailsOf('account-invitation')[0])[0]);

        foreach (['deactivate', 'reactivate'] as $action) {
            $version = self::staffPost($this->client, self::mainOf($id) . '/' . $action, ['version' => $version])->toArray()['version'];
        }
        $this->clock->advance(60);
        self::assertSame('cancelled', $this->client->request('GET', self::ADMIN_CUSTOMERS . $id)->toArray()['mainPerson']['invitationDelivery']);
        self::assertSame(202, self::staffPost($this->client, self::mainOf($id) . '/invite/resend', ['version' => $version])->getStatusCode());
        self::assertSame(204, self::invitationAccept($this->client, self::tokenOf(self::mailsOf('account-invitation')[1]))->getStatusCode());
    }

    /** Row D3i with an invitation by staff: the person who registers gets a link that works, and learns nothing staff typed. */
    public function testAnInvitedPersonWhoRegistersGetsTheInvitationAgain(): void
    {
        self::registrationMode('open');
        ['id' => $id, 'version' => $version] = self::staffPost($this->client, 'invitations', ['mainPerson' => ['email' => self::ADDRESS, 'firstName' => 'Stafftyped']])->toArray();
        $older = self::mailsOf('account-invitation')[0];
        $this->clock->advance(3 * 86400);
        self::assertSame(202, self::customerRegister($this->client, self::ADDRESS, ['firstName' => 'Somebody', 'locale' => 'de'])->getStatusCode());
        [, $newer] = self::mailsOf('account-invitation');

        self::assertSame(['cancelled', 'invitation_ended'], self::deliver($older));
        self::assertNeutral(self::invitationCheck($this->client, self::tokenOf($older)));
        $text = $this->rendered($newer->id);

        foreach (['Stafftyped', 'Somebody'] as $name) {
            self::assertStringNotContainsString($name, $text);
        }
        self::assertStringContainsString('/de/', $text, 'In the language of the request.');
        self::signInAs($this->client, self::staff('later@example.org'));
        $detail = $this->client->request('GET', self::ADMIN_CUSTOMERS . $id)->toArray();
        self::assertSame([$version, '2031-03-04T10:00:00+00:00', 'queued'], [$detail['version'], $detail['mainPerson']['invitedAt'], $detail['mainPerson']['invitationDelivery']], 'The date is the one of staff, the state is the one of the link that works.');
        self::assertSame(429, self::staffPost($this->client, self::mainOf($id) . '/invite/resend', ['version' => $version])->getStatusCode(), 'The person has just got one.');
        self::assertSame(204, self::invitationAccept($this->client, self::tokenOf($newer))->getStatusCode());
        self::assertSame('active', self::db()->fetchOne('SELECT status FROM customer_account'));
    }

    /** One mailbox has one spelling here as well, or the same person would be invited twice. */
    public function testAQuotedSpellingOfAnAddressCannotBeInvited(): void
    {
        foreach (['"rita"@example.org', '"r\\ita"@example.org', '"ri"."ta"@example.org'] as $spelling) {
            $refused = self::staffPost($this->client, 'invitations', ['mainPerson' => ['email' => $spelling]]);
            self::assertSame([422, [['field' => 'email', 'code' => 'invalid']]], [$refused->getStatusCode(), $refused->toArray(false)['violations']], $spelling);
        }
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM customer'));
    }

    /** R-31-49: the route takes no `share`, and what is hidden stays hidden. */
    public function testAResendSharesNothing(): void
    {
        self::staffPost($this->client, self::mainOf($this->guest()) . '/invite', ['version' => 1]);
        $id = (string) self::db()->fetchOne('SELECT id FROM customer');

        foreach ([['version' => 2, 'share' => true], ['version' => 2, 'share' => false], ['version' => 2, 'person' => true, 'addressIds' => []], ['version' => 2, "\0share" => true]] as $body) {
            self::assertSame('invalid_request', self::staffPost($this->client, self::mainOf($id) . '/invite/resend', $body)->toArray(false)['code']);
        }
        $this->clock->advance(900);
        self::assertSame(202, self::staffPost($this->client, self::mainOf($id) . '/invite/resend', ['version' => 2])->getStatusCode());
        self::assertSame([null, null], [self::db()->fetchOne('SELECT shared_at FROM customer_person'), self::db()->fetchOne('SELECT shared_at FROM customer')]);
        self::assertStringNotContainsString('Stafftyped', $this->rendered(self::mailsOf('account-invitation')[1]->id));
    }

    /** Customer, account, link and mail are one transaction: a full queue leaves nothing, and the older link lives. */
    public function testAnInvitationWhoseMailIsRefusedLeavesNothing(): void
    {
        $guest = $this->guest('guest@example.org');
        self::staffPost($this->client, 'invitations', ['mainPerson' => ['email' => self::ADDRESS]]);
        $id = (string) self::db()->fetchOne('SELECT customer_id FROM customer_person WHERE email = ?', [self::ADDRESS]);
        $token = self::tokenOf(self::mailsOf('account-invitation')[0]);
        self::db()->executeStatement('UPDATE settings SET budget_queue_max = 1');
        self::getContainer()->get(EntityManagerInterface::class)->clear();
        $this->clock->advance(900);
        self::assertSame(200, $this->client->request('GET', '/api/me')->getStatusCode());
        $before = self::everything();

        foreach (['invitations' => ['mainPerson' => ['email' => 'new@example.org'], 'share' => true], self::mainOf($guest) . '/invite' => ['version' => 1, 'share' => true], self::mainOf($id) . '/invite/resend' => ['version' => 2]] as $action => $body) {
            $refused = self::staffPost($this->client, $action, $body);
            self::assertSame([429, 'rate_limited'], [$refused->getStatusCode(), $refused->toArray(false)['code']], $action);
            self::assertArrayHasKey('retry-after', $refused->getHeaders(false));
            self::assertArrayNotHasKey('violations', $refused->toArray(false), 'The queue refuses, not the pause between two mails.');
            self::assertSame($before, self::everything(), $action);
        }
        self::assertSame(204, self::invitationAccept($this->client, $token)->getStatusCode(), 'The earlier link still works.');
    }

    /** An account from the records move is `invited` without any link; the resend is the way on for it. */
    public function testAnInvitedAccountWithoutALinkGetsOneByTheResend(): void
    {
        $moved = self::customerWith(self::ADDRESS, 'invited')['customer'];
        self::assertSame(202, self::staffPost($this->client, self::mainOf($moved) . '/invite/resend', ['version' => 1])->getStatusCode());
        self::assertSame(204, self::invitationAccept($this->client, self::tokenOf(self::mailsOf('account-invitation')[0]))->getStatusCode());
    }

    /** A registration that waits and an invitation for the same person: the invitation wins, the other link is dead. */
    public function testAnInvitationEndsTheUseOfAWaitingRegistration(): void
    {
        self::registrationMode('open');
        self::customerRegister($this->client, self::ADDRESS);
        $registration = self::tokenOf(self::mailsOf('account-confirm')[0]);
        self::assertSame(201, self::staffPost($this->client, 'invitations', ['mainPerson' => ['email' => self::ADDRESS]])->getStatusCode());
        self::assertNeutral(self::customerConfirm($this->client, $registration));
        self::assertSame(['invite'], self::openLinks((string) self::db()->fetchOne('SELECT id FROM customer_account')));
        self::assertSame(204, self::invitationAccept($this->client, self::tokenOf(self::mailsOf('account-invitation')[0]))->getStatusCode());
        self::assertSame([1, 1], [(int) self::db()->fetchOne('SELECT COUNT(*) FROM customer'), (int) self::db()->fetchOne('SELECT COUNT(*) FROM customer_account')]);
    }

    /** @param array<mixed> $options */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new PersonKernel('test', true);
    }

    /** @param array<string, mixed> $body */
    private function patch(string $id, array $body): ResponseInterface
    {
        return $this->client->request('PATCH', self::ADMIN_CUSTOMERS . $id, ['headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'application/json'], 'json' => $body]);
    }

    /** A customer whom staff entered: a name and a phone number of the person that the person does not see. */
    private function guest(string $email = self::ADDRESS): string
    {
        ['customer' => $id, 'person' => $person] = self::customerWith($email, null, firstName: 'Stafftyped', lastName: 'Notes');
        self::db()->executeStatement("UPDATE customer SET source = 'staff' WHERE id = ?", [$id]);
        self::db()->executeStatement("UPDATE customer_person SET profile_source = 'staff' WHERE id = ?", [$person]);
        self::db()->insert('customer_contact', ['id' => Uuid::v7()->toRfc4122(), 'customer_id' => $id, 'person_id' => $person, 'kind' => 'phone', 'value' => '+49 30 999', 'source' => 'staff', 'created_at' => '2031-03-01 10:00:00', 'updated_at' => '2031-03-01 10:00:00']);

        return $id;
    }

    private function transport(string $outcome = RecordingTransport::ACCEPT): RecordingTransport
    {
        $transport = new RecordingTransport([$outcome]);
        self::getContainer()->get(SwitchableTransportFactory::class)->use($transport);

        return $transport;
    }

    private function rendered(string $intentId): string
    {
        $intent = self::getContainer()->get(MailIntents::class)->get($intentId);
        self::assertNotNull($intent);
        $mail = self::getContainer()->get(MailMessageBuilder::class)->build($intent)->email;

        return StreamContents::read($mail->getTextBody() ?? '') . StreamContents::read($mail->getHtmlBody() ?? '');
    }
}
