<?php

declare(strict_types=1);

namespace App\Tests\Functional\CustomerAccount;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Customers\Application\Person\HolderVersion;
use App\Core\Identity\Application\Area\EmailChangeLinks;
use App\Core\Identity\Application\LinkTokens;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Identity\Application\RegistrationBudgets;
use App\Core\Identity\Application\ResetMailRecords;
use App\Core\Mail\Application\SendMailIntent;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Mail\Infrastructure\Mime\MailMessageBuilder;
use App\Core\Shared\Application\AccountRoutes;
use App\Core\Shared\Application\AntiSpam\ClientKey;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\FieldSealer;
use App\Core\Shared\Application\FormTokens;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\CustomerAccounts;
use App\Tests\Support\MailWorker;
use App\Tests\Support\PersonKernel;
use App\Tests\Support\RecordingTransport;
use App\Tests\Support\SpyPasswordHasher;
use App\Tests\Support\StaffAccounts;
use App\Tests\Support\StreamContents;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Contracts\HttpClient\ResponseInterface;

/**
 * A customer's own details, password and e-mail address in the customer area (#2510; plan 31, R-31-05, R-31-35,
 * R-31-37 to R-31-39, R-31-70, R-31-74, AK-31-16). The negative cases of the issue: an e-mail change to an address a
 * staff account uses, a wrong current password that spends the sign-in windows, and the confirmation with no session,
 * the same account's, another customer's and a staff session.
 */
#[Group('critical')]
final class CustomerDetailsTest extends ApiTestCase
{
    use CustomerAccounts;
    use StaffAccounts;

    private const string SESSION = '__Host-bx_customer';

    private const string REMEMBER = '__Host-bx_customer_remember';

    private const string ME = '/api/customer/me';

    private const string OLD = 'carla@example.org';

    private const string NEW = 'carla.new@example.org';

    /** Stands for a step of its own among the statements of the data providers. */
    private const string TAKEN = 'the address is taken';

    private const string NEW_PASSWORD = 'a new sentence for carla to keep';

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    private Client $client;

    /** @var array{customer: string, person: string, account: ?string} */
    private array $carla;

    protected function setUp(): void
    {
        $this->client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $this->client->disableReboot();
        // The hasher of production takes 64 MiB and four passes per password, and this class hashes and compares about a
        // hundred times: on a busy machine that was minutes. What Argon2id does is PasswordHasherTest's subject.
        self::getContainer()->set(PasswordHasher::class, new SpyPasswordHasher());
        self::getContainer()->get(SettingsSeeder::class)->seed();
        self::customerAreaOn();
        $this->carla = self::customerWith(self::OLD);
    }

    public function testACustomerReadsAndChangesTheirOwnDetails(): void
    {
        self::assertSame(401, $this->client->request('GET', self::ME)->getStatusCode());
        self::assertSame(200, self::customerSignIn($this->client, self::OLD)->getStatusCode());

        $me = $this->client->request('GET', self::ME);
        self::assertStringContainsString('no-store', (string) $me->getHeaders()['cache-control'][0]);
        $first = $me->toArray()['version'];
        self::assertSame([
            'id'                 => $this->carla['account'],
            'email'              => self::OLD,
            'firstName'          => 'Carla',
            'lastName'           => 'Customer',
            'locale'             => 'en',
            'displayName'        => 'Carla Customer',
            'customer'           => ['kind' => 'person', 'companyName' => null, 'vatId' => null, 'name' => 'Carla Customer'],
            'emailChangePending' => false,
            'version'            => $this->sight('Carla', 'Customer', 'en'),
        ], $me->toArray());

        $changed = $this->patch(['version' => $first, 'firstName' => ' Karla ', 'locale' => 'de']);
        self::assertSame(200, $changed->getStatusCode());
        $second = $this->sight('Karla', 'Customer', 'de');
        self::assertSame(['Karla', 'Customer', 'de', 'Karla Customer', $second], array_values(array_intersect_key($changed->toArray(), array_flip(['firstName', 'lastName', 'locale', 'displayName', 'version']))));
        self::assertSame(['Karla', 'Customer', 'de', 'customer', null, 2], array_values($this->person('first_name, last_name, locale, profile_source, p.shared_at, revision')));
        self::assertSame('{"authenticated":true,"displayName":"Karla Customer"}', $this->client->request('GET', '/api/customer/session')->getContent(), 'The session stays valid.');

        $stale = $this->patch(['version' => $first, 'lastName' => 'Late']);
        self::assertSame(409, $stale->getStatusCode());
        self::assertSame(['version_conflict', $second], [$stale->toArray(false)['code'], $stale->toArray(false)['currentVersion']]);

        // R-31-05: the address is no member of this body.
        $address = $this->patch(['version' => $second, 'email' => self::NEW]);
        self::assertSame([422, 'invalid_request'], [$address->getStatusCode(), $address->toArray(false)['code']]);

        foreach ([['version' => $second], ['version' => $second, 'status' => 'trash'], ['version' => $second, 'lastName' => 'x', 'sharedAt' => null], ['version' => $second, 'phone' => '+49 2133 1234'], ['version' => $second, 'customer' => ['kind' => 'person', 'mainPerson' => null]]] as $body) {
            self::assertSame('invalid_request', $this->patch($body)->toArray(false)['code'], json_encode($body, \JSON_THROW_ON_ERROR));
        }
        $long = $this->patch(['version' => $second, 'firstName' => str_repeat('x', 101), 'locale' => 'xx']);
        self::assertSame(422, $long->getStatusCode());
        self::assertEqualsCanonicalizing(['firstName', 'locale'], array_column($long->toArray(false)['violations'], 'field'));
        self::assertSame(400, $this->client->request('PATCH', self::ME, ['headers' => $this->headers('application/merge-patch+json'), 'body' => '[1]'])->getStatusCode());
        self::assertSame(413, $this->patch(['version' => $second, 'lastName' => str_repeat('x', 5000)])->getStatusCode());
        self::assertSame([self::OLD, 'Karla', 'Customer', 2], array_values($this->person('email, first_name, last_name, revision')), 'No refusal changed anything.');

        $emptied = $this->patch(['version' => $second, 'lastName' => '']);
        self::assertSame([null, 'Karla', $this->sight('Karla', null, 'de')], [$emptied->toArray()['lastName'], $emptied->toArray()['displayName'], $emptied->toArray()['version']]);
    }

    /**
     * The `version` of the own details is a number over what the customer sees (issue 2826). What staff write where
     * the customer cannot see it neither refuses the customer's next change nor shows in the number, and the change
     * leaves that write as it is. What the customer can see refuses a change that was made on the sight of before.
     */
    public function testAHiddenWriteOfStaffDoesNotRefuseAnOwnChangeAndAVisibleOneDoes(): void
    {
        self::db()->executeStatement("UPDATE customer_person SET first_name = 'Stafftyped', last_name = 'Hidden', profile_source = 'staff' WHERE id = ?", [$this->carla['person']]);
        self::customerSignIn($this->client, self::OLD);
        $read = $this->client->request('GET', self::ME)->toArray();
        self::assertSame([null, null, $this->sight(null, null, 'en')], [$read['firstName'], $read['lastName'], $read['version']]);

        // Staff change what the customer does not see, between the customer's read and write.
        self::db()->executeStatement("UPDATE customer SET kind = 'company', company_name = 'Hidden Ltd', source = 'staff', revision = revision + 1 WHERE id = ?", [$this->carla['customer']]);
        self::db()->executeStatement("UPDATE customer_person SET last_name = 'Hidden too' WHERE id = ?", [$this->carla['person']]);
        self::assertSame($read['version'], $this->client->request('GET', self::ME)->toArray()['version'], 'The number does not tell that something hidden changed.');

        $own = $this->patch(['version' => $read['version'], 'locale' => 'fr']);
        self::assertSame(200, $own->getStatusCode(), $own->getContent(false));
        self::assertSame([null, null, 'fr', ['kind' => 'person', 'companyName' => null, 'vatId' => null, 'name' => self::OLD]], [$own->toArray()['firstName'], $own->toArray()['lastName'], $own->toArray()['locale'], $own->toArray()['customer']]);
        self::assertSame(['Stafftyped', 'Hidden too', 'company', 'Hidden Ltd', 'staff', 'fr', 3], array_values($this->person('first_name, last_name, kind, company_name, profile_source, locale, revision')), 'The hidden values are those staff wrote, untouched.');

        // Staff change what the customer does see: the language, sharing the name, or sharing the company.
        $seen = $own->toArray()['version'];

        foreach (["UPDATE customer_person SET locale = 'it'", "UPDATE customer_person SET shared_at = '2031-03-02 09:00:00'", "UPDATE customer SET shared_at = '2031-03-02 09:00:00'"] as $visible) {
            self::db()->executeStatement($visible);
            self::db()->executeStatement('UPDATE customer SET revision = revision + 1');
            $before = $this->person('first_name, last_name, locale, company_name, revision');
            $refused = $this->patch(['version' => $seen, 'firstName' => 'Late']);
            $current = $this->client->request('GET', self::ME)->toArray()['version'];
            self::assertSame([409, 'version_conflict', $current], [$refused->getStatusCode(), $refused->toArray(false)['code'], $refused->toArray(false)['currentVersion']]);
            self::assertNotSame($seen, $current);
            self::assertSame($before, $this->person('first_name, last_name, locale, company_name, revision'), 'A refused change writes nothing.');
            $seen = $current;
        }

        // The revision staff name is no version here: no client can use it to get past the comparison.
        $revision = (int) $this->person('revision')['revision'];
        $byRevision = $this->patch(['version' => $revision, 'locale' => 'nl']);
        self::assertSame([409, 'version_conflict', $seen], [$byRevision->getStatusCode(), $byRevision->toArray(false)['code'], $byRevision->toArray(false)['currentVersion']]);
        self::assertStringNotContainsString('"currentVersion":' . $revision . '}', $byRevision->getContent(false));
        self::assertSame(200, $this->patch(['version' => $seen, 'locale' => 'nl'])->getStatusCode(), 'And the number of the current sight is accepted.');
    }

    public function testWhatStaffEnteredStaysHiddenAndAnOwnEditNeverUncoversIt(): void
    {
        self::db()->executeStatement("UPDATE customer_person SET first_name = 'Stafftyped', last_name = 'Hidden', profile_source = 'staff' WHERE id = ?", [$this->carla['person']]);
        self::customerSignIn($this->client, self::OLD);

        $me = $this->client->request('GET', self::ME);
        self::assertSame([null, null, null], [$me->toArray()['firstName'], $me->toArray()['lastName'], $me->toArray()['displayName']]);
        self::assertStringNotContainsString('Stafftyped', $me->getContent());

        // The language alone changes nothing about who entered the name.
        $locale = $this->patch(['version' => $me->toArray()['version'], 'locale' => 'fr']);
        self::assertSame([200, null], [$locale->getStatusCode(), $locale->toArray()['lastName']]);
        self::assertSame(['Stafftyped', 'Hidden', 'staff', 'fr'], array_values($this->person('first_name, last_name, profile_source, locale')));

        // An own name replaces both: the hidden last name does not become visible by it.
        $own = $this->patch(['version' => $locale->toArray()['version'], 'firstName' => 'Carla']);
        self::assertSame(['Carla', null], [$own->toArray()['firstName'], $own->toArray()['lastName']]);
        self::assertStringNotContainsString('Hidden', $own->getContent());
        self::assertSame(['Carla', null, 'customer'], array_values($this->person('first_name, last_name, profile_source')));

        // What staff shared is visible.
        self::db()->executeStatement("UPDATE customer_person SET last_name = 'Shared', profile_source = 'staff', shared_at = '2031-03-02 09:00:00' WHERE id = ?", [$this->carla['person']]);
        self::assertSame('Shared', $this->client->request('GET', self::ME)->toArray()['lastName']);
    }

    public function testANewPasswordKeepsThisBrowserAndEndsEveryOtherSessionAndDevice(): void
    {
        self::customerSignIn($this->client, self::OLD, override: ['remember' => true]);
        $jar = $this->client->getKernelBrowser()->getCookieJar();
        $otherSession = clone ($jar->get(self::SESSION, '/', 'localhost') ?? throw new \LogicException('No session.'));
        $otherRemember = clone ($jar->get('__Host-bx_customer_remember', '/', 'localhost') ?? throw new \LogicException('No remember cookie.'));
        $jar->clear();
        self::customerSignIn($this->client, self::OLD);
        $before = $jar->get(self::SESSION, '/', 'localhost')?->getValue();
        self::assertSame(2, $this->devices());

        $short = $this->post('/api/customer/change-password', ['currentPassword' => self::CUSTOMER_PASSWORD, 'newPassword' => 'short']);
        self::assertSame([422, [['field' => 'newPassword', 'code' => 'too_short']]], [$short->getStatusCode(), $short->toArray(false)['violations']]);
        $extra = $this->post('/api/customer/change-password', ['currentPassword' => self::CUSTOMER_PASSWORD, 'newPassword' => self::NEW_PASSWORD, 'email' => self::NEW]);
        self::assertSame('invalid_request', $extra->toArray(false)['code']);
        $wrong = $this->post('/api/customer/change-password', ['currentPassword' => 'not the password of carla', 'newPassword' => self::NEW_PASSWORD]);
        self::assertSame([422, [['field' => 'currentPassword', 'code' => 'invalid']]], [$wrong->getStatusCode(), $wrong->toArray(false)['violations']]);
        self::assertSame([1, 2], [$this->version(), $this->devices()], 'No refusal changed anything.');

        $changed = $this->post('/api/customer/change-password', ['currentPassword' => self::CUSTOMER_PASSWORD, 'newPassword' => self::NEW_PASSWORD]);
        self::assertSame([204, ''], [$changed->getStatusCode(), $changed->getContent()]);
        self::assertSame([2, 1], [$this->version(), $this->devices()], 'One device is left, the one of this browser at the new version.');
        self::assertNotSame($before, $jar->get(self::SESSION, '/', 'localhost')?->getValue(), 'This browser got a new session id.');
        self::assertSame(200, $this->client->request('GET', self::ME)->getStatusCode(), 'This browser stays signed in.');

        $notice = $this->intents('password-changed');
        self::assertCount(1, $notice);
        self::assertSame([self::OLD, 'customer', $this->carla['account']], [$notice[0]->address, $notice[0]->role, $notice[0]->accountOwnerId]);
        self::assertStringNotContainsString(self::NEW_PASSWORD, json_encode($notice[0]->payload(), \JSON_THROW_ON_ERROR));

        $jar->clear();
        $jar->set($otherSession);
        self::assertSame(401, $this->client->request('GET', self::ME)->getStatusCode(), 'The other session has ended.');
        $jar->clear();
        $jar->set($otherRemember);
        self::assertSame(401, $this->client->request('GET', self::ME)->getStatusCode(), 'And so has its "stay signed in".');
        $jar->clear();
        // A minute later for the windows: this test has made four attempts for the account from one client, and
        // five a minute are allowed.
        self::db()->executeStatement('DELETE FROM rate_limit_states');
        self::assertSame(401, self::customerSignIn($this->client, self::OLD)->getStatusCode(), 'The old password signs nobody in.');
        self::assertSame(200, self::customerSignIn($this->client, self::OLD, self::NEW_PASSWORD)->getStatusCode());
    }

    public function testAWrongCurrentPasswordSpendsTheSignInWindowsOfTheAccount(): void
    {
        self::customerSignIn($this->client, self::OLD);
        $statuses = [];

        // The window of an account per client holds five attempts a minute; the sign-in above was the first.
        for ($attempt = 0; $attempt < 6; ++$attempt) {
            $statuses[] = $this->post('/api/customer/change-password', ['currentPassword' => 'guess number ' . $attempt, 'newPassword' => self::NEW_PASSWORD])->getStatusCode();
        }
        self::assertContains(429, $statuses, 'Guessing the current password runs into the sign-in window.');
        self::assertSame([], array_diff($statuses, [422, 429]));

        $limited = $this->post('/api/customer/login/confirm', ['password' => self::CUSTOMER_PASSWORD]);
        self::assertSame(429, $limited->getStatusCode(), 'The step-up spends the same window.');
        self::assertGreaterThan(0, (int) ($limited->getHeaders(false)['retry-after'][0] ?? 0));
        self::assertSame(429, $this->post('/api/customer/email', ['newEmail' => self::NEW, 'password' => self::CUSTOMER_PASSWORD])->getStatusCode(), 'And so does the request for a new address.');

        $this->client->getKernelBrowser()->getCookieJar()->clear();
        self::assertSame(429, self::customerSignIn($this->client, self::OLD)->getStatusCode(), 'It is the window of the sign-in.');
        self::assertSame([1, 0], [$this->version(), \count($this->links())], 'Nothing changed.');
    }

    /** The rule of the registration and of staff (`PersonInput`): one spelling per mailbox. */
    public function testAQuotedSpellingOfAnAddressIsRefusedForTheChange(): void
    {
        self::customerSignIn($this->client, self::OLD);
        $refused = $this->post('/api/customer/email', ['newEmail' => '"carla.new"@example.org', 'password' => self::CUSTOMER_PASSWORD]);
        self::assertSame(422, $refused->getStatusCode());
        self::assertSame([['field' => 'newEmail', 'code' => 'invalid']], $refused->toArray(false)['violations']);
        self::assertSame([], $this->links());
    }

    public function testTheAddressChangesOnlyThroughTheConfirmedLink(): void
    {
        self::db()->executeStatement("UPDATE customer SET shared_at = '2031-03-02 09:00:00'");
        self::db()->executeStatement("UPDATE customer_person SET shared_at = '2031-03-02 09:00:00'");
        self::customerSignIn($this->client, self::OLD);

        $asked = $this->post('/api/customer/email', ['newEmail' => 'Carla.New@Example.ORG', 'password' => self::CUSTOMER_PASSWORD]);
        self::assertSame([202, ''], [$asked->getStatusCode(), $asked->getContent()]);
        self::assertStringContainsString('no-store', (string) $asked->getHeaders()['cache-control'][0]);
        self::assertSame([['user_id' => $this->carla['account'], 'entry' => 'account', 'purpose' => 'email_change', 'new_email' => self::NEW, 'security_version' => 1]], $this->links());
        self::assertSame(self::OLD, $this->person('email')['email'], 'The address stays until the link is confirmed.');

        $me = $this->client->request('GET', self::ME);
        self::assertTrue($me->toArray()['emailChangePending']);
        self::assertStringNotContainsString(self::NEW, $me->getContent(), 'The pending address is not shown.');

        [$first, $url, $mail] = $this->link();
        self::assertSame([self::NEW, 'customer'], [$mail->address, $mail->role]);
        self::assertStringEndsWith(AccountRoutes::path('en', 'confirm-email') . '?token=' . $first, $url);
        self::assertSame(43, \strlen($first));

        // R-31-37: the check reads and uses nothing up.
        foreach ([1, 2] as $ignored) {
            $checked = $this->linkPost('check', $first);
            self::assertSame([200, ['newEmail' => self::NEW]], [$checked->getStatusCode(), $checked->toArray()]);
        }
        self::assertSame(self::OLD, $this->person('email')['email']);

        // A new request replaces the link of the one before.
        self::assertSame(202, $this->post('/api/customer/email', ['newEmail' => 'second@example.org', 'password' => self::CUSTOMER_PASSWORD])->getStatusCode());
        [$second] = $this->link();
        self::assertNotSame($first, $second);

        foreach (['check', 'confirm'] as $route) {
            $dead = $this->linkPost($route, $first);
            self::assertSame([410, 'link_invalid'], [$dead->getStatusCode(), $dead->toArray(false)['code']]);
        }
        self::assertSame(self::OLD, $this->person('email')['email']);

        $session = $this->client->getKernelBrowser()->getCookieJar()->get(self::SESSION, '/', 'localhost')?->getValue();
        $confirmed = $this->linkPost('confirm', $second);
        self::assertSame([204, ''], [$confirmed->getStatusCode(), $confirmed->getContent()]);
        $person = $this->person('email, p.shared_at, c.shared_at AS company_shared_at, verified_at, revision');
        self::assertSame(['second@example.org', null, null, 2], [$person['email'], $person['shared_at'], $person['company_shared_at'], (int) $person['revision']], 'The address moved and what staff shared is withdrawn (R-31-74).');
        self::assertNotNull($person['verified_at'], 'The link proves the new address.');
        self::assertSame([2, 1], [$this->version(), $this->devices()]);

        // R-31-39: the browser of this very account stays signed in, under a new session id.
        self::assertNotSame($session, $this->client->getKernelBrowser()->getCookieJar()->get(self::SESSION, '/', 'localhost')?->getValue());
        $after = $this->client->request('GET', self::ME)->toArray();
        self::assertSame(['second@example.org', false], [$after['email'], $after['emailChangePending']]);

        $notice = $this->intents('account-email-changed');
        self::assertCount(1, $notice);
        self::assertSame(self::OLD, $notice[0]->address, 'The notice goes to the address of before.');
        self::assertStringNotContainsString('second@example.org', json_encode($notice[0]->payload(), \JSON_THROW_ON_ERROR), 'It does not name the new address.');

        self::assertSame(410, $this->linkPost('confirm', $second)->getStatusCode(), 'A link works once.');
        self::assertSame(401, self::customerSignIn($this->client, self::OLD)->getStatusCode(), 'The old address signs nobody in.');
        self::assertSame(200, self::customerSignIn($this->client, 'second@example.org')->getStatusCode());
    }

    /** @return iterable<string, array{string}> */
    public static function browsers(): iterable
    {
        yield 'no session' => ['none'];

        yield 'the session of the same account' => ['same'];

        yield 'the session of another customer' => ['other'];

        yield 'a staff session' => ['staff'];
    }

    /**
     * AK-31-16, R-31-39: a new address is confirmed in a session of the account that asked for it. Somebody else could
     * have asked for the address of a person who expects a mail of this site; a click in that mail, in whatever browser,
     * changes nothing.
     */
    #[DataProvider('browsers')]
    public function testOnlyASessionOfTheAccountThatAskedConfirmsTheNewAddress(string $browser): void
    {
        $dora = self::customerWith('dora@example.org', firstName: 'Dora', lastName: 'Other');
        self::customerSignIn($this->client, self::OLD);
        $this->post('/api/customer/email', ['newEmail' => self::NEW, 'password' => self::CUSTOMER_PASSWORD]);
        [$token] = $this->link();
        $jar = $this->client->getKernelBrowser()->getCookieJar();
        $carlaSession = clone ($jar->get(self::SESSION, '/', 'localhost') ?? throw new \LogicException('No session.'));

        if ('same' !== $browser) {
            $jar->clear();
        }

        if ('other' === $browser) {
            self::customerSignIn($this->client, 'dora@example.org');
        }

        if ('staff' === $browser) {
            self::signInAs($this->client, self::staff('staff@example.org'));
        }

        if ('same' === $browser) {
            $confirmed = $this->linkPost('confirm', $token);
            self::assertSame(204, $confirmed->getStatusCode());
            self::assertSame([self::NEW, 2], [$this->person('email')['email'], $this->version()]);
            self::assertStringContainsString(self::SESSION . '=', implode("\n", $confirmed->getHeaders()['set-cookie'] ?? []), 'The session that confirmed is reissued.');
            self::assertSame(self::NEW, $this->client->request('GET', self::ME)->toArray()['email']);

            return;
        }
        $sessions = [self::sessions('customer_session'), self::sessions('app_session')];
        $held = $jar->get(self::SESSION, '/', 'localhost')?->getValue();
        $before = [$this->person('email, revision, p.shared_at, verified_at'), $this->version(), $this->devices(), $this->links(true)];

        foreach (['check', 'confirm'] as $route) {
            $refused = $this->linkPost($route, $token);
            self::assertSame(401, $refused->getStatusCode(), $route);
            self::assertSame(['type' => 'about:blank', 'title' => 'Unauthorized', 'status' => 401, 'code' => 'sign_in_required'], array_intersect_key($refused->toArray(false), array_flip(['type', 'title', 'status', 'code'])));
            self::assertStringNotContainsString(self::NEW, $refused->getContent(false), 'The answer does not name the address.');
            self::assertStringContainsString('no-store', (string) $refused->getHeaders(false)['cache-control'][0]);
            self::assertStringNotContainsString(self::SESSION . '=', implode("\n", $refused->getHeaders(false)['set-cookie'] ?? []), 'Nobody gets a session of the customer area.');
        }
        self::assertSame($before, [$this->person('email, revision, p.shared_at, verified_at'), $this->version(), $this->devices(), $this->links(true)], 'Nothing changed and the link is not used up.');
        self::assertSame([], $this->intents('account-email-changed'));
        self::assertSame($sessions, [self::sessions('customer_session'), self::sessions('app_session')], 'No session was created or ended.');
        self::assertSame($held, $jar->get(self::SESSION, '/', 'localhost')?->getValue());

        match ($browser) {
            'other' => self::assertSame(['dora@example.org', 1], [$this->client->request('GET', self::ME)->toArray()['email'], (int) self::db()->fetchOne('SELECT security_version FROM customer_account WHERE id = ?', [$dora['account']])], 'The other customer stays who they are.'),
            'staff' => self::assertSame([200, '{"authenticated":false}'], [$this->client->request('GET', '/api/me')->getStatusCode(), $this->client->request('GET', '/api/customer/session')->getContent()], 'The staff member stays signed in to the staff area only.'),
            default => self::assertSame('{"authenticated":false}', $this->client->request('GET', '/api/customer/session')->getContent()),
        };

        // The account that asked signs in, here with the session it still has, and the same link works.
        $jar->clear();
        $jar->set($carlaSession);
        self::assertSame([200, ['newEmail' => self::NEW]], [$this->linkPost('check', $token)->getStatusCode(), $this->linkPost('check', $token)->toArray()]);
        self::assertSame(204, $this->linkPost('confirm', $token)->getStatusCode());
        self::assertSame([self::NEW, 2], [$this->person('email')['email'], $this->version()]);
    }

    /** Without a customer session nothing is read and no window is spent: the answer comes before the form token. */
    public function testWithoutASessionTheLinkRoutesAnswerBeforeAnythingIsReadOrSpent(): void
    {
        $windows = (int) self::db()->fetchOne('SELECT COUNT(*) FROM rate_limit_states');

        foreach (['check', 'confirm'] as $route) {
            foreach ([['token' => str_repeat('a', 43)], ['token' => ['an' => 'array'], 'entry' => 'admin'], []] as $body) {
                $refused = $this->post('/api/customer/email/' . $route, $body);
                self::assertSame([401, 'sign_in_required'], [$refused->getStatusCode(), $refused->toArray(false)['code'] ?? null], $route);
                self::assertArrayNotHasKey('set-cookie', $refused->getHeaders(false), 'And it starts no session.');
            }
        }
        self::assertSame($windows, (int) self::db()->fetchOne('SELECT COUNT(*) FROM rate_limit_states'));
        self::assertSame([0, 0], [self::sessions('customer_session'), self::sessions('app_session')]);
    }

    /** @return iterable<string, array{string, string}> */
    public static function linksThatWentDeadWhileTheirMailWaited(): iterable
    {
        yield 'a new password or "End all sessions"' => ['UPDATE customer_account SET security_version = security_version + 1', 'email_change_version'];

        yield 'a deactivated account' => ["UPDATE customer_account SET status = 'deactivated'", 'email_change_account'];

        yield 'a customer in the trash' => ["UPDATE customer SET status = 'trash' WHERE id = (SELECT customer_id FROM customer_person WHERE email = 'carla@example.org')", 'email_change_account'];

        yield 'another customer took the address' => [self::TAKEN, 'email_change_taken'];

        yield 'a replaced link' => ["UPDATE invitation SET revoked_at = '2031-03-01 10:00:00'", 'invitation_ended'];

        yield 'the customer area switched off' => ['', 'email_change_area_off'];
    }

    /**
     * R-31-35, R-31-38: a mail whose link the confirmation would refuse does not go out. The worker asks the rule of
     * the confirmation right before it sends, so what happened while the mail waited in the queue counts.
     */
    #[DataProvider('linksThatWentDeadWhileTheirMailWaited')]
    public function testTheWorkerCancelsTheMailOfALinkThatCanNoLongerBeConfirmed(string $change, string $reason): void
    {
        self::customerSignIn($this->client, self::OLD);
        self::assertSame(202, $this->post('/api/customer/email', ['newEmail' => self::NEW, 'password' => self::CUSTOMER_PASSWORD])->getStatusCode());
        [$token, , $intent] = $this->link();

        if ('' === $change) {
            self::customerAreaOn(false);
        } else {
            $this->happen($change);
        }
        $server = new RecordingTransport();
        (MailWorker::handler(self::getContainer(), $server))(new SendMailIntent($intent->id));

        self::assertSame([], $server->accepted, 'Nothing was handed to the mail server.');
        self::assertSame(['status' => 'cancelled', 'failure_reason' => $reason, 'payload' => null], self::db()->fetchAssociative('SELECT status, failure_reason, payload FROM mail_intent WHERE id = ?', [$intent->id]));

        if ('' === $change) {
            self::assertSame(404, $this->linkPost('confirm', $token)->getStatusCode(), 'With the area off no route confirms the link.');

            return;
        }
        // The guard and the confirmation ask one rule: what the worker held back, the confirmation refuses.
        self::db()->executeStatement('DELETE FROM rate_limit_states');
        $signedIn = 200 === self::customerSignIn($this->client, self::OLD)->getStatusCode();
        $confirmed = $this->linkPost('confirm', $token);
        self::assertSame($signedIn ? [410, 'link_invalid'] : [401, 'sign_in_required'], [$confirmed->getStatusCode(), $confirmed->toArray(false)['code'] ?? null]);
        self::assertSame(self::OLD, $this->person('email')['email']);
    }

    /** The other side of the same rule: a link that can be confirmed is mailed. */
    public function testTheWorkerSendsTheMailOfALinkThatCanBeConfirmed(): void
    {
        self::customerSignIn($this->client, self::OLD);
        self::assertSame(202, $this->post('/api/customer/email', ['newEmail' => self::NEW, 'password' => self::CUSTOMER_PASSWORD])->getStatusCode());
        [$token, , $intent] = $this->link();
        $server = new RecordingTransport();
        (MailWorker::handler(self::getContainer(), $server))(new SendMailIntent($intent->id));

        self::assertCount(1, $server->accepted);
        self::assertSame('accepted', self::db()->fetchOne('SELECT status FROM mail_intent WHERE id = ?', [$intent->id]));
        self::assertSame(204, $this->linkPost('confirm', $token)->getStatusCode());
    }

    /** @return iterable<string, array{'password'|'email'}> */
    public static function changesThatEndTheRememberedSignIn(): iterable
    {
        yield 'a new password' => ['password'];

        yield 'a confirmed new address' => ['email'];
    }

    /**
     * Plan 31, section 5.2: a change that keeps this browser signed in takes the remembered sign-in of its device
     * away, so the answer also takes the cookie of it out of the browser. The session goes on.
     */
    #[DataProvider('changesThatEndTheRememberedSignIn')]
    public function testAChangeThatKeepsThisBrowserClearsItsRememberCookie(string $change): void
    {
        self::customerSignIn($this->client, self::OLD, override: ['remember' => true]);
        $jar = $this->client->getKernelBrowser()->getCookieJar();
        $old = clone ($jar->get(self::REMEMBER, '/', 'localhost') ?? throw new \LogicException('No remember cookie.'));

        if ('email' === $change) {
            self::assertSame(202, $this->post('/api/customer/email', ['newEmail' => self::NEW, 'password' => self::CUSTOMER_PASSWORD])->getStatusCode());
            [$token] = $this->link();
            $changed = $this->linkPost('confirm', $token);
        } else {
            $changed = $this->post('/api/customer/change-password', ['currentPassword' => self::CUSTOMER_PASSWORD, 'newPassword' => self::NEW_PASSWORD]);
        }
        self::assertSame(204, $changed->getStatusCode());
        $cleared = array_values(array_filter($changed->getHeaders()['set-cookie'] ?? [], static fn (string $cookie): bool => str_starts_with($cookie, self::REMEMBER . '=')));
        self::assertCount(1, $cleared);
        self::assertMatchesRegularExpression('~^' . self::REMEMBER . '=deleted; expires=[^;]+; Max-Age=0; path=/; secure; httponly; samesite=strict$~', $cleared[0]);
        self::assertNull($jar->get(self::REMEMBER, '/', 'localhost'), 'The browser has dropped it.');
        self::assertSame(200, $this->client->request('GET', self::ME)->getStatusCode(), 'The session goes on.');
        self::assertSame([1, null], [$this->devices(), self::db()->fetchOne('SELECT series FROM remember_device WHERE user_id = ?', [$this->carla['account']])]);

        $jar->clear();
        $jar->set($old);
        self::assertSame(401, $this->client->request('GET', self::ME)->getStatusCode(), 'And the cookie of before restores nothing.');
    }

    /** R-31-39 and the step-up row of section 6.1: a renewed session is as strong as the one before, never stronger. */
    public function testALinkGivesARememberedSessionNoFreshSignInAndACheckedPasswordDoes(): void
    {
        self::customerSignIn($this->client, self::OLD, override: ['remember' => true]);
        $jar = $this->client->getKernelBrowser()->getCookieJar();
        $jar->expire(self::SESSION, '/', 'localhost');
        self::assertSame(200, $this->client->request('GET', self::ME)->getStatusCode(), '"Stay signed in" restores a session.');
        $endOthers = fn (): ResponseInterface => $this->client->request('POST', '/api/customer/devices/end-others', ['headers' => $this->headers(), 'body' => '{}']);
        self::assertSame('password_confirmation_required', $endOthers()->toArray(false)['code'] ?? null);

        self::assertSame(202, $this->post('/api/customer/email', ['newEmail' => self::NEW, 'password' => self::CUSTOMER_PASSWORD])->getStatusCode());
        [$token] = $this->link();
        self::assertSame(204, $this->linkPost('confirm', $token)->getStatusCode());
        self::assertSame(self::NEW, $this->client->request('GET', self::ME)->toArray()['email'], 'The browser that confirmed stays signed in.');
        $refused = $endOthers();
        self::assertSame([403, 'password_confirmation_required'], [$refused->getStatusCode(), $refused->toArray(false)['code'] ?? null], 'The link gave no fresh sign-in.');

        self::assertSame(204, $this->post('/api/customer/change-password', ['currentPassword' => self::CUSTOMER_PASSWORD, 'newPassword' => self::NEW_PASSWORD])->getStatusCode());
        self::assertSame(204, $endOthers()->getStatusCode(), 'The password was checked a moment ago.');
    }

    /** @return iterable<string, array{string}> */
    public static function deadLinks(): iterable
    {
        yield 'expired' => ["UPDATE invitation SET expires_at = '2001-01-01 00:00:00'"];

        yield 'replaced' => ["UPDATE invitation SET revoked_at = '2031-03-01 10:00:00'"];

        yield 'used' => ["UPDATE invitation SET accepted_at = '2031-03-01 10:00:00'"];

        yield 'a link of the staff area' => ["UPDATE invitation SET entry = 'admin'"];

        yield 'another purpose' => ["UPDATE invitation SET purpose = 'invite'"];

        yield 'a new security version' => ['UPDATE customer_account SET security_version = security_version + 1'];

        yield 'a target another customer took' => [self::TAKEN];

        yield 'a record without a target' => ['UPDATE invitation SET new_email = NULL'];

        yield 'a holder that is no customer account' => ["UPDATE invitation SET user_id = '0193f5f0-0000-7000-8000-00000000beef'"];
    }

    /** R-31-38. */
    #[DataProvider('deadLinks')]
    public function testEveryDeadLinkGetsTheSameNeutralAnswerAndChangesNothing(string $change): void
    {
        self::customerSignIn($this->client, self::OLD);
        $this->post('/api/customer/email', ['newEmail' => self::NEW, 'password' => self::CUSTOMER_PASSWORD]);
        [$token] = $this->link();
        $this->happen($change);
        // A new security version ended the session that asked; the account signs in again and asks with the old link.
        self::assertSame(200, self::customerSignIn($this->client, self::OLD)->getStatusCode());
        $before = [$this->person('email, revision'), $this->links(true)];

        foreach (['check', 'confirm'] as $route) {
            $dead = $this->linkPost($route, $token);
            self::assertSame(410, $dead->getStatusCode());
            self::assertSame(['type' => 'about:blank', 'title' => 'Gone', 'status' => 410, 'code' => 'link_invalid'], array_intersect_key($dead->toArray(false), array_flip(['type', 'title', 'status', 'code'])));
            self::assertStringNotContainsString(self::NEW, $dead->getContent(false));
        }
        self::assertSame($before, [$this->person('email, revision'), $this->links(true)], 'Nothing was used up or changed.');
        self::assertSame([], $this->intents('account-email-changed'));
    }

    /** @return iterable<string, array{string}> */
    public static function accountsWithoutASignIn(): iterable
    {
        yield 'a deactivated account' => ["UPDATE customer_account SET status = 'deactivated'"];

        yield 'a customer in the trash' => ["UPDATE customer SET status = 'trash'"];
    }

    /** An account that can no longer sign in has no session to confirm in: its link is dead with it (R-31-38). */
    #[DataProvider('accountsWithoutASignIn')]
    public function testTheLinkOfAnAccountThatCanNoLongerSignInChangesNothing(string $change): void
    {
        self::customerSignIn($this->client, self::OLD);
        $this->post('/api/customer/email', ['newEmail' => self::NEW, 'password' => self::CUSTOMER_PASSWORD]);
        [$token] = $this->link();
        self::db()->executeStatement($change);
        $before = [$this->person('email, revision'), $this->links(true)];

        foreach (['check', 'confirm'] as $route) {
            // The session of before has ended with the account, and a new sign-in is refused.
            $dead = $this->linkPost($route, $token);
            self::assertSame([401, 'sign_in_required'], [$dead->getStatusCode(), $dead->toArray(false)['code'] ?? null]);
            self::assertStringNotContainsString(self::NEW, $dead->getContent(false));
        }
        self::assertSame(401, self::customerSignIn($this->client, self::OLD)->getStatusCode());
        self::assertSame($before, [$this->person('email, revision'), $this->links(true)], 'Nothing was used up or changed.');
        self::assertSame([], $this->intents('account-email-changed'));
    }

    public function testATokenThatIsNoTokenAndAMissingFormTokenAreRefused(): void
    {
        self::customerSignIn($this->client, self::OLD);

        foreach (['', 'short', str_repeat('a', 43), ['an' => 'array'], null] as $token) {
            foreach (['check', 'confirm'] as $route) {
                $form = get_object_vars(self::getContainer()->get(FormTokens::class)->issue(FormTokens::EMAIL_CHANGE));
                $dead = $this->post('/api/customer/email/' . $route, ['token' => $token] + $form);
                self::assertSame([410, 'link_invalid'], [$dead->getStatusCode(), $dead->toArray(false)['code']]);
            }
        }
        $token = str_repeat('a', 43);
        $form = get_object_vars(self::getContainer()->get(FormTokens::class)->issue(FormTokens::EMAIL_CHANGE));
        $foreign = get_object_vars(self::getContainer()->get(FormTokens::class)->issue(FormTokens::ACCOUNT_LOGIN));

        foreach (['check', 'confirm'] as $route) {
            $path = '/api/customer/email/' . $route;
            self::assertSame('token_invalid', $this->post($path, ['token' => $token])->toArray(false)['code'], 'Without a form token.');
            self::assertSame('token_invalid', $this->post($path, ['token' => $token] + $foreign)->toArray(false)['code'], 'With the form token of another purpose.');
            self::assertSame('token_invalid', $this->post($path, ['token' => $token, 'hp' => 'filled'] + $form)->toArray(false)['code'], 'With the honeypot filled.');
            self::assertSame('invalid_request', $this->post($path, ['token' => $token, 'entry' => 'admin'] + $form)->toArray(false)['code'], 'With a member that chooses an area.');
            self::assertSame(403, $this->client->request('POST', $path, ['headers' => ['Origin' => 'https://evil.example', 'Content-Type' => 'application/json'], 'json' => ['token' => $token] + $form])->getStatusCode());
        }
    }

    public function testAnAddressAnotherCustomerHoldsGetsTheSameAnswerAndNoLink(): void
    {
        self::customerWith('dora@example.org', firstName: 'Dora', lastName: 'Holder');
        self::customerWith('guest@example.org', null);
        self::customerSignIn($this->client, self::OLD);
        $free = $this->post('/api/customer/email', ['newEmail' => self::NEW, 'password' => self::CUSTOMER_PASSWORD]);
        $mails = \count($this->intents('account-email-change'));
        self::assertSame(1, $mails);

        foreach (['dora@example.org', 'guest@example.org'] as $taken) {
            $answer = $this->post('/api/customer/email', ['newEmail' => $taken, 'password' => self::CUSTOMER_PASSWORD]);
            self::assertSame([$free->getStatusCode(), $free->getContent()], [$answer->getStatusCode(), $answer->getContent()], 'The same answer as for a free address.');
            $open = array_values(array_filter($this->links(true), static fn (array $row): bool => null === $row['revoked_at']));
            self::assertSame([null], array_column($open, 'new_email'), 'One open record, without a target: it replaced the link of before and cannot be redeemed.');
        }
        self::assertCount($mails, $this->intents('account-email-change'), 'No link goes out for a taken address.');
        self::assertSame(['dora@example.org'], array_map(static fn (MailIntent $intent): string => $intent->address, $this->intents('account-exists')), 'The holder with an account is told; the guest, who has none, is not.');
        self::assertTrue($this->client->request('GET', self::ME)->toArray()['emailChangePending'], 'The customer has asked. Whether a link exists, the answer does not say.');
    }

    /**
     * What a customer can read after the request, for an address that is free, one a customer with an account holds,
     * one of a guest whom only staff entered, and a free one whose mail window somebody else has spent: nothing differs,
     * so nothing tells whether an address belongs to a customer.
     */
    public function testNothingACustomerCanReadAfterTheRequestTellsWhetherTheAddressIsTaken(): void
    {
        self::customerWith('dora@example.org', firstName: 'Dora', lastName: 'Holder');
        self::customerWith('guest@example.org', null);
        self::customerSignIn($this->client, self::OLD);
        $links = self::getContainer()->get(EmailChangeLinks::class);
        $now = self::getContainer()->get(Clock::class)->now();
        $guess = str_repeat('A', LinkTokens::LENGTH);
        $seen = [];
        $kinds = ['free' => 'nobody@example.org', 'of a customer with an account' => 'dora@example.org', 'of a guest' => 'guest@example.org', 'free, its mail window spent' => 'spent@example.org'];

        foreach ($kinds as $kind => $address) {
            // Every kind starts as a first request in an hour of its own.
            self::db()->executeStatement('DELETE FROM rate_limit_states');
            self::db()->executeStatement('DELETE FROM invitation WHERE user_id = ?', [$this->carla['account']]);

            if ('spent@example.org' === $address) {
                self::assertTrue(self::getContainer()->get(RegistrationBudgets::class)->changeMail($address));
            }
            $body = ['newEmail' => $address, 'password' => self::CUSTOMER_PASSWORD];
            $seen[$kind] = [
                'the request'                    => $this->seen($this->post('/api/customer/email', $body)),
                'own details'                    => $this->seen($this->client->request('GET', self::ME)),
                'devices'                        => $this->seen($this->client->request('GET', '/api/customer/devices')),
                'session'                        => $this->seen($this->client->request('GET', '/api/customer/session')),
                'a second request'               => $this->seen($this->post('/api/customer/email', $body)),
                'own details after it'           => $this->seen($this->client->request('GET', self::ME)),
                'check of a guessed link'        => $this->seen($this->linkPost('check', $guess)),
                'confirmation of a guessed link' => $this->seen($this->linkPost('confirm', $guess)),
                'rows, and the open ones'        => [\count($this->links()), \count(array_filter($this->links(true), static fn (array $row): bool => null === $row['revoked_at']))],
                'pending until, and no longer'   => [
                    $links->pending((string) $this->carla['account'], 1, $now->modify('+172799 seconds')),
                    $links->pending((string) $this->carla['account'], 1, $now->modify('+172800 seconds')),
                ],
            ];
        }
        $free = $seen['free'];
        self::assertSame([202, ''], \array_slice($free['the request'], 0, 2));
        self::assertSame([202, ''], \array_slice($free['a second request'], 0, 2));
        self::assertSame([200, true], [$free['own details'][0], json_decode((string) $free['own details'][1], true, 8, \JSON_THROW_ON_ERROR)['emailChangePending']]);
        self::assertSame([410, 410], [$free['check of a guessed link'][0], $free['confirmation of a guessed link'][0]]);
        self::assertSame([1, 1], $free['rows, and the open ones'], 'The second request stored nothing.');
        self::assertSame([true, false], $free['pending until, and no longer'], '48 hours from the first request.');

        foreach (array_keys($kinds) as $kind) {
            self::assertSame($free, $seen[$kind], 'An address ' . $kind . ' reads as a free one.');
        }
        self::assertSame(['nobody@example.org'], array_map(static fn (MailIntent $intent): string => $intent->address, $this->intents('account-email-change')), 'Only the free address got a link.');
        self::assertSame(['dora@example.org'], array_map(static fn (MailIntent $intent): string => $intent->address, $this->intents('account-exists')));
    }

    /** The one link that was mailed keeps working when the customer asks again, for example with a second click. */
    public function testASecondRequestForTheSameAddressLeavesTheLinkThatWasMailed(): void
    {
        self::customerSignIn($this->client, self::OLD);
        $ask = fn (string $address): array => $this->seen($this->post('/api/customer/email', ['newEmail' => $address, 'password' => self::CUSTOMER_PASSWORD]));
        $first = $ask(self::NEW);
        [$token] = $this->link();
        $rows = $this->links(true);

        self::assertSame($first, $ask('Carla.New@example.org'), 'The same answer, also for another spelling of the address.');
        self::assertSame($rows, $this->links(true), 'Nothing new is stored, and the link of before is not revoked.');
        self::assertCount(1, $this->intents('account-email-change'), 'No second mail within the quarter of an hour of the address.');
        self::assertSame([200, ['newEmail' => self::NEW]], [$this->linkPost('check', $token)->getStatusCode(), $this->linkPost('check', $token)->toArray()]);

        // The same windows are spent: three requests an hour for the account, whatever was stored.
        self::assertSame([202, 429], [$ask(self::NEW)[0], $ask(self::NEW)[0]]);
        self::assertSame($rows, $this->links(true));

        // A quarter of an hour later the same address gets a new link, which replaces the first.
        self::db()->executeStatement('DELETE FROM rate_limit_states');
        self::assertSame(202, $ask(self::NEW)[0]);
        [$second] = $this->link();
        self::assertNotSame($token, $second);
        self::assertCount(2, $this->intents('account-email-change'));
        self::assertSame(410, $this->linkPost('check', $token)->getStatusCode());
        self::assertSame(204, $this->linkPost('confirm', $second)->getStatusCode());
        self::assertSame(self::NEW, $this->person('email')['email']);
    }

    /**
     * Issue 2832: nobody has proven the new address yet, so the mail to it names nobody. The name is a text of the
     * sender: with it in the greeting, anybody could have this site mail a line of their choice to any address.
     */
    public function testTheMailToTheNewAddressNamesNobody(): void
    {
        self::db()->executeStatement("UPDATE customer_person SET first_name = 'Gewinn unter', last_name = 'https://evil.example/jetzt', profile_source = 'customer' WHERE id = ?", [$this->carla['person']]);
        self::customerSignIn($this->client, self::OLD);
        self::assertSame('Gewinn unter https://evil.example/jetzt', $this->client->request('GET', self::ME)->toArray()['displayName'], 'The account has that name.');

        self::assertSame(202, $this->post('/api/customer/email', ['newEmail' => self::NEW, 'password' => self::CUSTOMER_PASSWORD])->getStatusCode());
        [, , $intent] = $this->link();
        $mail = self::getContainer()->get(MailMessageBuilder::class)->build($intent)->email;
        $parts = [
            StreamContents::read($mail->getTextBody() ?? ''),
            StreamContents::read($mail->getHtmlBody() ?? ''),
            $mail->getHeaders()->toString(),
            json_encode($intent->payload(), \JSON_THROW_ON_ERROR|\JSON_UNESCAPED_SLASHES),
        ];

        foreach ($parts as $part) {
            self::assertStringNotContainsString('evil.example', $part);
            self::assertStringNotContainsString('Gewinn', $part);
        }
        self::assertNull($intent->recipientName());
        self::assertSame([self::NEW, ''], [$mail->getTo()[0]->getAddress(), $mail->getTo()[0]->getName()]);
        // The wording is the one of the staff area: what the mail is and what it is not, before the link.
        self::assertStringContainsString('This message does not confirm a registration.', $parts[0]);
    }

    /**
     * Issue 2832: the change of an address has a mail window of its own. It leaves the window of a registration for
     * that address alone, and it is the window the staff area uses for its changes.
     */
    public function testTheRequestSpendsTheMailWindowOfAChangeAndNotTheOneOfARegistration(): void
    {
        self::customerSignIn($this->client, self::OLD);
        self::assertSame(202, $this->post('/api/customer/email', ['newEmail' => self::NEW, 'password' => self::CUSTOMER_PASSWORD])->getStatusCode());
        self::assertCount(1, $this->intents('account-email-change'));

        $budgets = self::getContainer()->get(RegistrationBudgets::class);
        self::assertFalse($budgets->changeMail(self::NEW), 'The window of a change is spent for this address.');
        self::assertTrue($budgets->mail(self::NEW), 'A registration for this address still gets its mail.');
    }

    /** The first address can have been a slip: another address replaces it at once, with or without a mail. */
    public function testARequestForAnotherAddressReplacesTheOneBeforeAtOnce(): void
    {
        self::customerWith('dora@example.org', firstName: 'Dora', lastName: 'Holder');
        self::customerSignIn($this->client, self::OLD);
        $ask = fn (string $address): int => $this->post('/api/customer/email', ['newEmail' => $address, 'password' => self::CUSTOMER_PASSWORD])->getStatusCode();
        $open = fn (): array => array_column(array_filter($this->links(true), static fn (array $row): bool => null === $row['revoked_at']), 'new_email');

        self::assertSame(202, $ask('slip@example.org'));
        [$slip] = $this->link();
        self::assertSame(202, $ask(self::NEW));
        [$token] = $this->link();
        self::assertEqualsCanonicalizing(['slip@example.org', self::NEW], array_map(static fn (MailIntent $intent): string => $intent->address, $this->intents('account-email-change')), 'The second address got its link within the waiting time of the first.');
        self::assertSame([self::NEW], $open());
        self::assertSame([410, 200], [$this->linkPost('check', $slip)->getStatusCode(), $this->linkPost('check', $token)->getStatusCode()]);

        // Back to the first address while its mail window is spent: it replaces too, as a record that sends no link.
        self::assertSame(202, $ask('slip@example.org'));
        self::assertSame([null], $open());
        self::assertCount(2, $this->intents('account-email-change'));
        self::assertSame(410, $this->linkPost('check', $token)->getStatusCode());

        // A record without a link stands for its address as a link does, for a free and for a taken address.
        self::db()->executeStatement('DELETE FROM rate_limit_states');
        $taken = [$ask('dora@example.org')];
        $rows = $this->links(true);
        $taken[] = $ask('dora@example.org');
        self::assertSame([202, 202], $taken);
        self::assertSame($rows, $this->links(true), 'The second request for a taken address stores nothing either.');
        self::assertSame(202, $ask('slip@example.org'));
        self::assertCount(\count($rows) + 1, $this->links(true), 'And another address replaces it.');
    }

    /** R-31-37: a check reads and uses nothing up, whatever the spelling of the path; the operation decides. */
    public function testTheCheckOfALinkUsesNothingUpInAnotherSpellingOfItsPath(): void
    {
        self::customerSignIn($this->client, self::OLD);
        $this->post('/api/customer/email', ['newEmail' => self::NEW, 'password' => self::CUSTOMER_PASSWORD]);
        [$token] = $this->link();

        $checked = $this->spelled('/api/customer/email/%63heck', $token);
        self::assertSame([200, '{"newEmail":"' . self::NEW . '"}'], [$checked->getStatusCode(), $checked->getContent()], 'The router reads the path as the check, and so does the operation.');
        self::assertSame([self::OLD, 1], [$this->person('email')['email'], $this->version()]);
        self::assertSame([['accepted_at' => null, 'revoked_at' => null]], array_map(static fn (array $row): array => array_intersect_key($row, ['accepted_at' => 0, 'revoked_at' => 0]), $this->links(true)), 'The link is still open.');

        self::assertSame(204, $this->spelled('/api/customer/email/%63onfirm', $token)->getStatusCode());
        self::assertSame([self::NEW, 2], [$this->person('email')['email'], $this->version()]);
    }

    public function testTheHolderOfATakenAddressGetsOneNeutralNoticeADay(): void
    {
        $dora = self::customerWith('dora@example.org', firstName: 'Dora', lastName: 'Holder');
        self::customerWith('left@example.org', 'deactivated', firstName: 'Lena', lastName: 'Left');
        self::customerSignIn($this->client, self::OLD);
        $ask = fn (string $address): int => $this->post('/api/customer/email', ['newEmail' => $address, 'password' => self::CUSTOMER_PASSWORD])->getStatusCode();

        self::assertSame(202, $ask('dora@example.org'));
        $notices = $this->intents('account-exists');
        self::assertCount(1, $notices);
        self::assertSame(['dora@example.org', 'customer', null], [$notices[0]->address, $notices[0]->role, $notices[0]->accountOwnerId], 'A neutral notice names no owner.');
        $fields = $notices[0]->payload()['request']['fields'] ?? null;
        self::assertIsArray($fields);
        self::assertIsString($fields['link'] ?? null);
        $signIn = '/en/account/sign-in';
        self::assertSame($signIn, AccountRoutes::path('en', 'sign-in'));
        self::assertStringEndsWith($signIn, self::getContainer()->get(FieldSealer::class)->open($fields['link']), 'Where the holder signs in; no token, nothing to redeem.');
        $payload = json_encode($notices[0]->payload(), \JSON_THROW_ON_ERROR);

        // Nothing about the person who asked: not the address, not the name, not an id.
        foreach ([self::OLD, 'Carla', 'Customer', (string) $this->carla['account'], $this->carla['person'], $this->carla['customer']] as $canary) {
            self::assertStringNotContainsString($canary, $payload);
        }
        // The notice does not name its owner, so the erasure finds it through a private record of this area.
        self::assertSame(
            [['user_id' => $dora['account'], 'entry' => 'account']],
            self::db()->fetchAllAssociative('SELECT user_id, entry FROM reset_mail_record WHERE id = ?', [$notices[0]->recordId]),
        );
        self::assertNull(self::getContainer()->get(ResetMailRecords::class)->orphanedOwnerOf($notices[0]->recordId), 'Its owner is looked for among the customer accounts.');

        // Later the same day: the quarter of an hour of the mail window and the hour of the request window have
        // passed, the day of the notice has not.
        $day = sha1('register_notice-' . self::getContainer()->get(ClientKey::class)->emailKey('dora@example.org'));
        self::db()->executeStatement('DELETE FROM rate_limit_states WHERE id <> ?', [$day]);
        self::assertSame(202, $ask('dora@example.org'));
        self::assertCount(1, $this->intents('account-exists'), 'No second notice on the same day.');

        // A holder whose account is deactivated is told nothing: the notice says "you already have an account".
        self::assertSame(202, $ask('left@example.org'));
        self::assertCount(1, $this->intents('account-exists'));

        // The next day.
        self::db()->executeStatement('DELETE FROM rate_limit_states');
        self::assertSame(202, $ask('dora@example.org'));
        self::assertCount(2, $this->intents('account-exists'));
        self::assertSame([], $this->intents('account-email-change'), 'No link ever went to an address somebody holds.');
    }

    public function testAnAddressAStaffAccountUsesIsFreeForACustomerAndTheStaffAccountStaysUntouched(): void
    {
        $staff = self::staff('team@example.org');
        $before = self::db()->fetchAssociative('SELECT email, status, security_version, password_hash FROM app_user WHERE id = ?', [$staff]);
        self::customerSignIn($this->client, self::OLD);

        $asked = $this->post('/api/customer/email', ['newEmail' => 'team@example.org', 'password' => self::CUSTOMER_PASSWORD]);
        self::assertSame([202, ''], [$asked->getStatusCode(), $asked->getContent()], 'The neutral answer, as for any address.');
        [$token, , $mail] = $this->link();
        self::assertSame('team@example.org', $mail->address);
        self::assertSame([], $this->intents('account-exists'), 'The staff account is not told and not asked.');

        self::assertSame(204, $this->linkPost('confirm', $token)->getStatusCode());
        self::assertSame('team@example.org', $this->person('email')['email']);
        self::assertSame($before, self::db()->fetchAssociative('SELECT email, status, security_version, password_hash FROM app_user WHERE id = ?', [$staff]), 'R-31-03: nothing links the two.');
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM invitation WHERE user_id = ?', [$staff]));
    }

    public function testTheRequestChecksThePasswordTheAddressAndItsWindow(): void
    {
        self::customerSignIn($this->client, self::OLD);
        $cases = [
            [['newEmail' => self::NEW, 'password' => 'not the password of carla'], [['field' => 'password', 'code' => 'invalid']]],
            [['newEmail' => 'CARLA@example.org', 'password' => self::CUSTOMER_PASSWORD], [['field' => 'newEmail', 'code' => 'own_address']]],
            [['newEmail' => 'no address', 'password' => self::CUSTOMER_PASSWORD], [['field' => 'newEmail', 'code' => 'invalid']]],
            [['newEmail' => ['a@example.org'], 'password' => self::CUSTOMER_PASSWORD], [['field' => 'newEmail', 'code' => 'invalid']]],
        ];

        foreach ($cases as [$body, $violations]) {
            $refused = $this->post('/api/customer/email', $body);
            self::assertSame([422, $violations], [$refused->getStatusCode(), $refused->toArray(false)['violations']]);
        }
        self::assertSame('invalid_request', $this->post('/api/customer/email', ['newEmail' => self::NEW, 'password' => self::CUSTOMER_PASSWORD, 'entry' => 'admin'])->toArray(false)['code']);
        self::assertSame([], $this->links());
        self::assertSame([], $this->intents('account-email-change'));
    }

    public function testThreeRequestsAnHourPerAccount(): void
    {
        self::customerSignIn($this->client, self::OLD);
        $statuses = [];

        foreach (['a', 'b', 'c', 'd'] as $name) {
            $statuses[] = $this->post('/api/customer/email', ['newEmail' => $name . '@example.org', 'password' => self::CUSTOMER_PASSWORD])->getStatusCode();
        }
        self::assertSame([202, 202, 202, 429], $statuses);
        self::assertCount(3, $this->links(true));
    }

    public function testEveryRouteNeedsACustomerSessionAndTheModule(): void
    {
        $routes = [
            ['GET', self::ME, null],
            ['PATCH', self::ME, ['version' => 1, 'lastName' => 'X']],
            ['POST', '/api/customer/change-password', ['currentPassword' => self::CUSTOMER_PASSWORD, 'newPassword' => self::NEW_PASSWORD]],
            ['POST', '/api/customer/email', ['newEmail' => self::NEW, 'password' => self::CUSTOMER_PASSWORD]],
        ];
        $send = fn (string $method, string $path, ?array $body): int => (null === $body ? $this->client->request('GET', $path) : ('PATCH' === $method ? $this->patch($body) : $this->post($path, $body)))->getStatusCode();

        foreach ($routes as [$method, $path, $body]) {
            self::assertSame(401, $send($method, $path, $body), $method . ' ' . $path . ' without a session');
        }
        self::signInAs($this->client, self::staff('staff@example.org'));

        foreach ($routes as [$method, $path, $body]) {
            self::assertSame(401, $send($method, $path, $body), $method . ' ' . $path . ' with a staff session');
        }
        self::assertSame([self::OLD, 1, 1], [$this->person('email')['email'], (int) $this->person('revision')['revision'], $this->version()]);

        self::customerAreaOn(false);

        foreach ([...$routes, ['POST', '/api/customer/email/check', ['token' => 'x']], ['POST', '/api/customer/email/confirm', ['token' => 'x']]] as [$method, $path, $body]) {
            self::assertSame(404, $send($method, $path, $body), $method . ' ' . $path . ' with the customer area off');
        }
    }

    /** @param array<mixed> $options */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new PersonKernel('test', true);
    }

    /** @return array<string, string> */
    private function headers(string $type = 'application/json'): array
    {
        return ['Origin' => self::SITE, 'Content-Type' => $type];
    }

    /** @param array<string, mixed> $body */
    private function post(string $path, array $body): ResponseInterface
    {
        return $this->client->request('POST', $path, ['headers' => $this->headers(), 'body' => json_encode($body, \JSON_THROW_ON_ERROR)]);
    }

    /** @param array<string, mixed> $body */
    private function patch(array $body): ResponseInterface
    {
        return $this->client->request('PATCH', self::ME, ['headers' => $this->headers('application/merge-patch+json'), 'body' => json_encode($body, \JSON_THROW_ON_ERROR)]);
    }

    private function linkPost(string $route, string $token): ResponseInterface
    {
        return $this->post('/api/customer/email/' . $route, ['token' => $token, 'hp' => ''] + get_object_vars(self::getContainer()->get(FormTokens::class)->issue(FormTokens::EMAIL_CHANGE)));
    }

    /** A link request whose path reaches the kernel exactly as it is written here, with the cookies of the browser. */
    private function spelled(string $path, string $token): Response
    {
        $body = ['token' => $token, 'hp' => ''] + get_object_vars(self::getContainer()->get(FormTokens::class)->issue(FormTokens::EMAIL_CHANGE));
        $server = ['HTTP_ORIGIN' => self::SITE, 'CONTENT_TYPE' => 'application/json', 'HTTP_ACCEPT' => 'application/json'];
        $cookies = $this->client->getKernelBrowser()->getCookieJar()->allValues('https://localhost/');
        $request = Request::create('https://localhost' . $path, 'POST', cookies: $cookies, server: $server, content: json_encode($body, \JSON_THROW_ON_ERROR));
        self::assertSame($path, $request->getPathInfo());

        return $this->client->getKernelBrowser()->getKernel()->handle($request);
    }

    /**
     * Everything of an answer a browser can read: status, body and headers. Of the headers that differ between any
     * two answers, `Date` and `Expires` go, which carry the second of the answer, and a cookie keeps its name and
     * attributes.
     *
     * @return array{int, string, array<string, list<string>>}
     */
    private function seen(ResponseInterface $answer): array
    {
        $headers = $answer->getHeaders(false);
        unset($headers['date'], $headers['expires']);

        if (isset($headers['set-cookie'])) {
            $headers['set-cookie'] = array_map(static fn (string $cookie): string => (string) preg_replace('/=[^;]*/', '', $cookie, 1), $headers['set-cookie']);
        }
        ksort($headers);

        return [$answer->getStatusCode(), $answer->getContent(false), $headers];
    }

    /** The `version` of somebody who sees these values of themselves and a private customer. */
    private function sight(?string $firstName, ?string $lastName, string $locale): int
    {
        return HolderVersion::of([self::OLD, $firstName, $lastName, $locale, 'person', null, null]);
    }

    /** What happened meanwhile: a statement, or that somebody else took the wished address. */
    private function happen(string $change): void
    {
        self::TAKEN === $change ? self::customerWith(self::NEW, null) : self::db()->executeStatement($change);
    }

    /** @return array<string, mixed> columns of Carla, `p`, and of the customer she belongs to, `c` */
    private function person(string $columns): array
    {
        $row = self::db()->fetchAssociative('SELECT ' . $columns . ' FROM customer_person p JOIN customer c ON c.id = p.customer_id WHERE p.id = ?', [$this->carla['person']]);
        self::assertIsArray($row);

        return array_map(static fn (mixed $value): mixed => is_numeric($value) && !str_starts_with((string) $value, '+') ? (int) $value : $value, $row);
    }

    private function version(): int
    {
        return (int) self::db()->fetchOne('SELECT security_version FROM customer_account WHERE id = ?', [$this->carla['account']]);
    }

    private function devices(): int
    {
        return (int) self::db()->fetchOne('SELECT COUNT(*) FROM remember_device WHERE user_id = ?', [$this->carla['account']]);
    }

    /**
     * The link rows of Carla's account, oldest first.
     *
     * @return list<array<string, mixed>>
     */
    private function links(bool $withState = false): array
    {
        $columns = 'user_id, entry, purpose, new_email, security_version' . ($withState ? ', accepted_at, revoked_at' : '');
        $rows = self::db()->fetchAllAssociative('SELECT ' . $columns . ' FROM invitation WHERE user_id = ? ORDER BY created_at, id', [$this->carla['account']]);

        return array_map(static fn (array $row): array => array_replace($row, ['security_version' => (int) $row['security_version']]), $rows);
    }

    /**
     * The newest link mail: its token, its address in the mail and the queued mail.
     *
     * @return array{string, string, MailIntent}
     */
    private function link(): array
    {
        $record = self::db()->fetchOne('SELECT id FROM invitation WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT 1', [$this->carla['account']]);
        self::assertIsString($record);
        $intent = self::getContainer()->get(EntityManagerInterface::class)->getRepository(MailIntent::class)->findOneBy(['occasion' => 'account-email-change', 'recordId' => $record]);
        self::assertInstanceOf(MailIntent::class, $intent);
        $fields = $intent->payload()['request']['fields'] ?? null;
        self::assertIsArray($fields);
        self::assertIsString($fields['link'] ?? null);
        $url = self::getContainer()->get(FieldSealer::class)->open($fields['link']);
        parse_str((string) parse_url($url, \PHP_URL_QUERY), $query);
        self::assertIsString($query['token'] ?? null);

        return [$query['token'], $url, $intent];
    }

    /** @return list<MailIntent> */
    private function intents(string $occasion): array
    {
        return array_values(self::getContainer()->get(EntityManagerInterface::class)->getRepository(MailIntent::class)->findBy(['occasion' => $occasion]));
    }
}
