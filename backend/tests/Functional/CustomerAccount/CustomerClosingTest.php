<?php

declare(strict_types=1);

namespace App\Tests\Functional\CustomerAccount;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\FormTokens;
use App\Core\Shared\Infrastructure\SystemClock;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\AllTables;
use App\Tests\Support\CustomerAccounts;
use App\Tests\Support\PersonKernel;
use App\Tests\Support\SampleRows;
use App\Tests\Support\SpyPasswordHasher;
use App\Tests\Support\StaffAccounts;
use App\Tests\Support\StatementFault;
use Doctrine\ORM\EntityManagerInterface;
use Monolog\Handler\TestHandler;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\BrowserKit\Cookie;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Component\Uid\Uuid;
use Symfony\Contracts\HttpClient\ResponseInterface;

/**
 * A customer closes their account (#2511; plan 31, 8.2, R-31-58, R-31-101, R-31-102, AK-31-26): one transaction for the
 * addresses they see, the trash, the sessions, the devices and the links, and nothing of it comes back with a staff restore.
 */
#[Group('critical')]
final class CustomerClosingTest extends ApiTestCase
{
    use AllTables;
    use CustomerAccounts;
    use SampleRows;
    use StaffAccounts;

    private const string EMAIL = 'carla@example.org';

    private const string SESSION = '__Host-bx_customer';

    private const string REMEMBER = '__Host-bx_customer_remember';

    /** Counters and locks of a request; everything else must be as before when a closing fails. */
    private const array MOVING = ['rate_limit_states', 'lock_keys', 'customer_session', 'sessions'];

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    private Client $client;

    /** @var array{customer: string, person: string, account: ?string} */
    private array $carla;

    protected function setUp(): void
    {
        $this->client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $this->client->disableReboot();
        // The remembered token is compared with the wall clock by the framework.
        self::getContainer()->set(Clock::class, new SystemClock());
        self::getContainer()->set(PasswordHasher::class, new SpyPasswordHasher());
        self::getContainer()->get(SettingsSeeder::class)->seed();
        self::customerAreaOn();
        $this->carla = self::customerWith(self::EMAIL);
    }

    public function testClosingErasesTheBookMovesToTheTrashAndConfirmsByMail(): void
    {
        $this->history();
        $neighbour = self::customerWith('neighbour@example.org');
        $this->address($neighbour['customer'], 'customer');
        $this->device((string) $neighbour['account']);
        $before = $this->everythingOf($neighbour);
        $jar = $this->client->getKernelBrowser()->getCookieJar();
        self::assertInstanceOf(Cookie::class, $jar->get(self::REMEMBER, '/', 'localhost'));

        $closed = $this->close();
        self::assertSame([204, ''], [$closed->getStatusCode(), $closed->getContent()]);
        self::assertStringContainsString('no-store', $closed->getHeaders()['cache-control'][0]);

        // The address staff entered and did not share stays for them, also as the default they gave it (R-31-101).
        $hidden = self::db()->fetchFirstColumn('SELECT id FROM customer_address WHERE customer_id = ?', [$this->carla['customer']]);
        self::assertSame([['staff'], 1], [$this->book(), \count($hidden)]);
        self::assertSame(['trash', $hidden[0], null], array_values($this->row('customer', 'status, default_billing_address_id, default_shipping_address_id')));
        self::assertSame([self::EMAIL, 'Carla'], array_values($this->row('customer_person', 'email, first_name')));
        self::assertNotNull($this->row('customer', 'trashed_at')['trashed_at']);
        self::assertSame([0, 0, 0], [$this->rowsOf('remember_device', 'user_id', (string) $this->carla['account']), $this->openLinks('invitation'), $this->openLinks('password_reset_request')]);
        self::assertSame(['active', 2], [$this->row('customer_account', 'status')['status'], (int) $this->row('customer_account', 'security_version')['security_version']], 'The account keeps its state; its sessions end by the security version.');
        self::assertNotNull($this->row('customer_account', 'password_hash')['password_hash']);
        self::assertSame(['approved', $this->carla['person'], 'Carla Customer'], array_values((array) self::db()->fetchAssociative('SELECT status, account_id, author_name FROM post_comment')), 'A published comment stays.');
        self::assertSame($before, $this->everythingOf($neighbour), 'Nobody else changes.');

        // This browser is signed out: no session row, no cookie of either kind.
        self::assertSame('{"authenticated":false}', $this->client->request('GET', '/api/customer/session')->getContent());
        self::assertSame(401, $this->client->request('GET', '/api/customer/me')->getStatusCode());
        self::assertNull($jar->get(self::REMEMBER, '/', 'localhost'));

        $mails = self::getContainer()->get(EntityManagerInterface::class)->getRepository(MailIntent::class)->findBy(['occasion' => 'account-closed']);
        self::assertCount(1, $mails);
        $request = $mails[0]->payload()['request'] ?? null;
        self::assertIsArray($request);
        self::assertIsArray($request['fields']);
        self::assertSame(['0', $this->carla['account']], [$request['fields']['customerAccessOnly'], $request['fields']['accountOwnerId']]);
        self::assertMatchesRegularExpression('/20\d\d/', (string) $request['fields']['closedAt']);
        self::assertSame(self::EMAIL, self::db()->fetchOne("SELECT address FROM mail_intent WHERE occasion = 'account-closed'"));
    }

    public function testAWrongPasswordChangesNothingAndIsCounted(): void
    {
        $this->history();
        $before = $this->everything();
        self::db()->executeStatement('DELETE FROM rate_limit_states');
        $statuses = [];

        foreach ([['password' => 'not the password of carla'], [], ['password' => null], ['password' => ['x']], ['password' => 'guess four'], ['password' => 'guess five'], ['password' => 'guess six']] as $body) {
            $response = $this->close($body);
            $statuses[] = $response->getStatusCode();

            if (422 === $response->getStatusCode()) {
                self::assertSame([['field' => 'password', 'code' => 'invalid']], $response->toArray(false)['violations']);
            }
        }
        self::assertSame([422, 422, 422, 422, 422, 429], \array_slice($statuses, 0, 6), 'The windows of the sign-in.');
        $right = $this->close();
        self::assertSame(429, $right->getStatusCode(), 'The right password waits too.');
        self::assertGreaterThan(0, (int) $right->getHeaders(false)['retry-after'][0]);
        self::assertSame($before, $this->everything());
        self::assertSame(200, $this->client->request('GET', '/api/customer/me')->getStatusCode(), 'The session is alive.');
    }

    /** @return iterable<string, array{non-empty-list<string>}> */
    public static function steps(): iterable
    {
        yield 'the default addresses' => [['~^UPDATE customer SET default_billing_address_id~']];

        yield 'in the middle of the address book' => [['~^DELETE FROM customer_address~', '~^DELETE FROM customer_address~']];

        yield 'the trash' => [['~^UPDATE customer SET .*status~']];

        yield 'the sessions' => [['~^UPDATE customer_account SET security_version~']];

        yield 'the devices' => [['~^DELETE FROM remember_device~']];

        yield 'the links' => [['~^UPDATE invitation~']];

        yield 'the password resets' => [['~^UPDATE password_reset_request~']];

        yield 'the confirmation' => [['~^INSERT INTO mail_intent~']];

        yield 'the commit' => [['~^INSERT INTO mail_intent~', '~^COMMIT$~']];
    }

    /** @param non-empty-list<string> $step */
    #[DataProvider('steps')]
    public function testAFailureAtAnyStepLeavesEverythingAsItWas(array $step): void
    {
        $this->history();
        $before = $this->everything();
        $fault = $this->fault();
        $fault->reach($step, static function () use ($step): never {
            if ('~^COMMIT$~' === array_last($step)) {
                // A server that cannot commit gives the transaction up before it answers.
                self::db()->rollBack();
            }

            throw new \RuntimeException('An invented failure of the database.');
        });
        $failed = $this->close();
        self::assertTrue($fault->met(), 'The closing reached this step.');
        self::assertSame(500, $failed->getStatusCode());
        self::assertStringNotContainsString('invented', $failed->getContent(false));
        // A failed transaction closes the entity manager; the next request of a real worker gets a new one.
        self::getContainer()->get('doctrine')->resetManager();
        self::assertSame($before, $this->everything());
        self::assertSame(200, $this->client->request('GET', '/api/customer/me')->getStatusCode(), 'The session is alive.');

        self::assertSame(204, $this->close()->getStatusCode(), 'A second try works.');
        self::assertSame(['trash', ['staff']], [$this->row('customer', 'status')['status'], $this->book()], 'The one they never saw stays for staff (R-31-101).');
    }

    public function testClosingEndsEverythingAndARestoreRevivesNothing(): void
    {
        self::assertSame(200, self::customerSignIn($this->client, self::EMAIL, override: ['remember' => true])->getStatusCode());
        self::assertSame(202, $this->post('/api/customer/email', ['newEmail' => 'new@example.org', 'password' => self::CUSTOMER_PASSWORD])->getStatusCode());
        $token = str_repeat('k', 43);
        self::db()->update('invitation', ['token_hash' => hash('sha256', $token)], ['user_id' => $this->carla['account']]);
        $jar = $this->client->getKernelBrowser()->getCookieJar();
        $other = [$jar->get(self::SESSION, '/', 'localhost'), $jar->get(self::REMEMBER, '/', 'localhost')];
        self::assertNotContains(null, $other);
        $jar->clear();
        self::assertSame(200, self::customerSignIn($this->client, self::EMAIL)->getStatusCode());
        $this->address($this->carla['customer'], 'staff');
        self::assertSame(204, $this->close()->getStatusCode());

        $dead = function (string $when) use ($jar, $other, $token): void {
            foreach ($other as $cookie) {
                self::assertInstanceOf(Cookie::class, $cookie);
                $jar->clear();
                $jar->set($cookie);
                self::assertSame(401, $this->client->request('GET', '/api/customer/me')->getStatusCode(), $cookie->getName() . ' ' . $when);
            }
            $jar->clear();
            $link = $this->post('/api/customer/email/confirm', ['token' => $token, 'hp' => ''] + get_object_vars(self::getContainer()->get(FormTokens::class)->issue(FormTokens::EMAIL_CHANGE)));
            self::assertGreaterThanOrEqual(400, $link->getStatusCode(), 'link ' . $when);
            self::assertSame(self::EMAIL, $this->row('customer_person', 'email')['email']);
        };
        $dead('after the closing');
        self::db()->executeStatement('DELETE FROM rate_limit_states');
        self::assertSame(401, self::customerSignIn($this->client, self::EMAIL)->getStatusCode(), 'Nobody signs in from the trash.');

        self::signInAs($this->client, self::staff('operator@example.org'));
        $revision = (int) $this->row('customer', 'revision')['revision'];
        self::assertSame(200, $this->post('/api/admin/customers/' . $this->carla['customer'] . '/restore', ['version' => $revision])->getStatusCode());
        $dead('after the restore');
        self::assertSame([['staff'], 0], [$this->book(), $this->rowsOf('remember_device', 'user_id', (string) $this->carla['account'])]);

        self::db()->executeStatement('DELETE FROM rate_limit_states');
        self::assertSame(200, self::customerSignIn($this->client, self::EMAIL)->getStatusCode(), 'Restored by staff, the customer signs in anew.');
    }

    public function testAFullMailQueueDropsOnlyTheConfirmation(): void
    {
        $this->history();
        self::db()->executeStatement('UPDATE settings SET budget_queue_max = 0');
        $handler = self::getContainer()->get('monolog.handler.main');
        self::assertInstanceOf(TestHandler::class, $handler);
        $handler->clear();
        self::assertSame(204, $this->close()->getStatusCode());
        $events = [];

        foreach ($handler->getRecords() as $record) {
            if (str_starts_with((string) ($record->context['event'] ?? ''), 'customer_account_closed')) {
                $events[] = $record->context;
            }
        }
        self::assertSame([
            ['event' => 'customer_account_closed', 'result' => 'success', 'accountId' => $this->carla['account']],
            ['event' => 'customer_account_closed_notice', 'result' => 'queue_full', 'accountId' => $this->carla['account']],
        ], $events, 'Ids only.');
        self::assertSame('trash', $this->row('customer', 'status')['status']);
        self::assertSame(0, (int) self::db()->fetchOne("SELECT COUNT(*) FROM mail_intent WHERE occasion = 'account-closed'"));
    }

    /** Every writer of the person model takes the customer's lock; a build-out that does not still loses nothing. */
    public function testAChangeInTheMiddleTakesTheClosingBack(): void
    {
        $this->history();
        $fault = $this->fault();
        $fault->reach(['~^UPDATE customer SET .*status~'], fn (): int|string => self::db()->executeStatement('UPDATE customer SET revision = revision + 1 WHERE id = ?', [$this->carla['customer']]));
        $book = $this->rowsOf('customer_address', 'customer_id', $this->carla['customer']);
        $refused = $this->close();
        self::assertSame([409, 'version_conflict'], [$refused->getStatusCode(), $refused->toArray(false)['code']]);
        self::assertSame(['active', $book], [$this->row('customer', 'status')['status'], $this->rowsOf('customer_address', 'customer_id', $this->carla['customer'])]);
    }

    public function testOnlyTheSignedInCustomerClosesAndOnlyWithThisBody(): void
    {
        self::assertSame(401, $this->close()->getStatusCode());
        self::signInAs($this->client, self::staff('operator@example.org'));
        self::assertSame(401, $this->close()->getStatusCode(), 'A staff session does not count.');
        $this->history();
        $before = $this->everything();

        foreach ([['id' => $this->carla['customer']], ['email' => 'other@example.org'], ['version' => 1]] as $member) {
            $refused = $this->close($member + ['password' => self::CUSTOMER_PASSWORD]);
            self::assertSame([422, 'invalid_request'], [$refused->getStatusCode(), $refused->toArray(false)['code']]);
        }

        foreach ([['https://foreign.invalid', 'application/json'], ['', 'application/json'], [self::SITE, 'text/plain']] as [$origin, $type]) {
            $refused = $this->client->request('POST', '/api/customer/close', ['headers' => ['Origin' => $origin, 'Content-Type' => $type], 'body' => json_encode(['password' => self::CUSTOMER_PASSWORD], \JSON_THROW_ON_ERROR)]);
            self::assertSame(403, $refused->getStatusCode(), $origin . ' ' . $type);
        }
        self::assertSame($before, $this->everything());
        self::customerAreaOn(false);
        self::assertSame(404, $this->close()->getStatusCode());
        self::assertSame(['active', 3], [$this->row('customer', 'status')['status'], $this->rowsOf('customer_address', 'customer_id', $this->carla['customer'])]);
    }

    /** @param array<mixed> $options */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new PersonKernel('test', true);
    }

    private function fault(): StatementFault
    {
        self::assertInstanceOf(PersonKernel::class, self::$kernel);

        return self::$kernel->statementFault();
    }

    private static function now(): int
    {
        return self::getContainer()->get(Clock::class)->now()->getTimestamp();
    }

    /** Carla signed in and remembered, with what a closing has to deal with: addresses of both kinds, links, a comment. */
    private function history(): void
    {
        self::assertSame(200, self::customerSignIn($this->client, self::EMAIL, override: ['remember' => true])->getStatusCode());
        $own = $this->address($this->carla['customer'], 'customer');
        $this->address($this->carla['customer'], 'customer');
        $hidden = $this->address($this->carla['customer'], 'staff');
        self::db()->update('customer', ['default_billing_address_id' => $hidden, 'default_shipping_address_id' => $own], ['id' => $this->carla['customer']]);
        $this->device((string) $this->carla['account']);
        self::sample(self::db(), 'invitation', ['user_id' => $this->carla['account'], 'entry' => 'account', 'purpose' => 'email-change', 'new_email' => 'wished@example.org', 'accepted_at' => null, 'revoked_at' => null]);
        self::sample(self::db(), 'password_reset_request', ['user_id' => $this->carla['account'], 'entry' => 'account', 'used_at' => null]);
        self::sample(self::db(), 'post_comment', ['author_kind' => 'customer', 'account_id' => $this->carla['person'], 'author_name' => 'Carla Customer', 'author_email' => null, 'status' => 'approved', 'locale' => 'en', 'parent_id' => null]);
    }

    /** @param array<string, mixed> $body */
    private function close(array $body = ['password' => self::CUSTOMER_PASSWORD]): ResponseInterface
    {
        return $this->post('/api/customer/close', $body);
    }

    /** @param array<string, mixed> $body */
    private function post(string $path, array $body): ResponseInterface
    {
        return $this->client->request('POST', $path, ['headers' => ['Origin' => self::SITE, 'Content-Type' => 'application/json'], 'body' => [] === $body ? '{}' : json_encode($body, \JSON_THROW_ON_ERROR)]);
    }

    /** @return list<mixed> who entered the addresses that are there */
    private function book(): array
    {
        return self::db()->fetchFirstColumn('SELECT source FROM customer_address WHERE customer_id = ?', [$this->carla['customer']]);
    }

    private function address(string $customer, string $source): string
    {
        $id = Uuid::v7()->toRfc4122();
        self::db()->insert('customer_address', ['id' => $id, 'customer_id' => $customer, 'source' => $source, 'created_at' => '2031-03-01 10:00:00', 'updated_at' => '2031-03-01 10:00:00', 'postal' => '{"lastName":"Customer","street":"Home Street 1","city":"Dormagen","country":"DE"}']);

        return $id;
    }

    private function device(string $account): void
    {
        $now = time();
        self::sample(self::db(), 'remember_device', ['user_id' => $account, 'entry' => 'account', 'security_version' => 1, 'created_at' => $now, 'last_used_at' => $now, 'remember_until' => null, 'series' => null, 'validator_hash' => null]);
    }

    /** @return array<string, mixed> */
    private function row(string $table, string $columns): array
    {
        $row = self::db()->fetchAssociative('SELECT ' . $columns . ' FROM ' . $table . ' WHERE id = ?', [match ($table) {
            'customer'        => $this->carla['customer'],
            'customer_person' => $this->carla['person'],
            default           => $this->carla['account'],
        }]);

        return false === $row ? [] : $row;
    }

    private function rowsOf(string $table, string $column, string $value): int
    {
        return (int) self::db()->fetchOne('SELECT COUNT(*) FROM ' . $table . ' WHERE ' . $column . ' = ?', [$value]);
    }

    private function openLinks(string $table): int
    {
        return (int) self::db()->fetchOne('SELECT COUNT(*) FROM ' . $table . ' WHERE user_id = ? AND ' . ('invitation' === $table ? 'revoked_at IS NULL AND accepted_at' : 'used_at') . ' IS NULL', [$this->carla['account']]);
    }

    /** @return array<string, list<array<string, mixed>>> every table of the database but the counters of the requests */
    private function everything(): array
    {
        $all = [];

        foreach (array_diff(self::allTables(self::db()), self::MOVING) as $table) {
            $rows = array_map(static fn (array $row): array => array_map(static fn (mixed $value): mixed => \is_resource($value) ? stream_get_contents($value) : $value, $row), self::db()->fetchAllAssociative('SELECT * FROM ' . self::db()->quoteSingleIdentifier($table)));
            // Reading the account touches its device, and that is no change of the closing.
            $rows = array_map(static fn (array $row): array => array_diff_key($row, 'remember_device' === $table ? ['last_used_at' => 1] : []), $rows);
            sort($rows);
            $all[$table] = $rows;
        }

        return $all;
    }

    /**
     * @param array{customer: string, person: string, account: ?string} $person
     *
     * @return list<mixed>
     */
    private function everythingOf(array $person): array
    {
        return [
            self::db()->fetchAssociative('SELECT * FROM customer WHERE id = ?', [$person['customer']]),
            self::db()->fetchAssociative('SELECT * FROM customer_person WHERE id = ?', [$person['person']]),
            self::db()->fetchAssociative('SELECT * FROM customer_account WHERE id = ?', [$person['account']]),
            self::db()->fetchAllAssociative('SELECT * FROM customer_address WHERE customer_id = ?', [$person['customer']]),
            self::db()->fetchAllAssociative('SELECT * FROM remember_device WHERE user_id = ?', [$person['account']]),
        ];
    }
}
