<?php

declare(strict_types=1);

namespace App\Tests\Functional\CustomerAccount;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Identity\Domain\LinkPurpose;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\FormTokens;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\AllTables;
use App\Tests\Support\CustomerAccounts;
use App\Tests\Support\CustomerLinks;
use App\Tests\Support\CustomerRegistrations;
use App\Tests\Support\InterferingLockStore;
use App\Tests\Support\MutableClock;
use App\Tests\Support\PersonKernel;
use App\Tests\Support\SpyPasswordHasher;
use App\Tests\Support\StaffAccounts;
use App\Tests\Support\TableSnapshot;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Uid\Uuid;
use Symfony\Contracts\HttpClient\ResponseInterface;

/**
 * R-31-122: a step that comes from an account locks the customer it read before, and a person can have moved to another
 * customer until the lock is there. No route of today moves anybody; a later package lets staff do it. Then each of
 * these steps would act under the lock of the wrong customer, so it reads again and gives its neutral refusal.
 *
 * The same question for the session (R-31-126, R-31-127, R-31-139): somebody else had the lock first and closed or deactivated the
 * account or ended its sessions. Then no writing route of the signed-in area changes anything, although the firewall let the
 * request in. `writes()` holds all of these routes; a new one belongs there.
 */
#[Group('critical')]
final class MovedPersonTest extends ApiTestCase
{
    use AllTables;
    use CustomerAccounts;
    use CustomerLinks;
    use CustomerRegistrations;
    use StaffAccounts;

    private const string EMAIL = 'carla@example.org';

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    private Client $client;

    /** @var array{customer: string, person: string, account: ?string} */
    private array $carla;

    /** Moves the person to the other customer. */
    private \Closure $move;

    /** What happens at the next moment the lock of her customer is taken. */
    private ?\Closure $meanwhile = null;

    #[\Override]
    protected function setUp(): void
    {
        $this->client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $this->client->disableReboot();
        self::getContainer()->set(Clock::class, new MutableClock());
        self::getContainer()->set(PasswordHasher::class, new SpyPasswordHasher());
        self::getContainer()->get(SettingsSeeder::class)->seed();
        self::customerAreaOn();
        $carla = self::customerWith(self::EMAIL);
        $other = self::customerWith('other@example.org')['customer'];
        $move = static fn (): int|string => self::db()->executeStatement('UPDATE customer_person SET customer_id = ? WHERE id = ?', [$other, $carla['person']]);
        $this->carla = $carla;
        $this->move = $move;
        self::getContainer()->set('app.limiter_lock_factory', new LockFactory(new InterferingLockStore('customer-' . $carla['customer'], function (): void {
            [$change, $this->meanwhile] = [$this->meanwhile, null];

            if ($change instanceof \Closure) {
                $change();
            }
        })));
    }

    /** A session names the customer it was opened for, so it ends with the move, and a new sign-in names the new one. */
    public function testASessionEndsWhenThePersonBelongsToAnotherCustomer(): void
    {
        self::customerSignIn($this->client, self::EMAIL);
        self::assertSame(200, $this->client->request('GET', '/api/customer/me')->getStatusCode());
        ($this->move)();
        self::assertSame(401, $this->client->request('GET', '/api/customer/me')->getStatusCode());
        self::assertSame(200, self::customerSignIn($this->client, self::EMAIL)->getStatusCode());
        self::assertSame(200, $this->client->request('GET', '/api/customer/me')->getStatusCode());
    }

    /** @return iterable<string, array{string, int, ?string}> the step, its neutral status and code */
    public static function steps(): iterable
    {
        yield 'sign-in' => ['login', 401, 'invalid_credentials'];

        yield 'password asked again' => ['step-up', 422, 'validation'];

        yield 'new password' => ['change-password', 422, 'validation'];

        yield 'new address' => ['email', 422, 'validation'];

        yield 'link for the new address' => ['email/confirm', 410, 'link_invalid'];

        yield 'link for a new password' => ['reset', 410, 'link_invalid'];

        yield 'closing' => ['close', 422, 'validation'];

        yield 'an address of the book' => ['addresses', 401, 'sign_in_required'];

        yield 'own details' => ['me', 401, 'sign_in_required'];

        yield 'a contact detail' => ['contacts', 401, 'sign_in_required'];

        yield 'staff deactivate' => ['deactivate', 404, null];

        yield 'staff end the sessions' => ['end-sessions', 404, null];
    }

    #[DataProvider('steps')]
    public function testAStepUnderTheLockOfTheFormerCustomerChangesNothing(string $step, int $status, ?string $code): void
    {
        self::customerSignIn($this->client, self::EMAIL);

        if (\in_array($step, ['deactivate', 'end-sessions'], true)) {
            self::signInAs($this->client, self::staff('operator@example.org'));
        }
        $act = $this->step($step);
        $before = $this->rows();
        $this->meanwhile = $this->move;
        $refused = $act();
        self::assertNull($this->meanwhile, 'She moved at the lock.');
        self::assertSame([$status, $code], [$refused->getStatusCode(), $refused->toArray(false)['code'] ?? null]);
        self::assertSame($before, $this->rows(), 'Nothing but the move happened.');
    }

    /** @return iterable<string, array{string, string, int, ?string}> the statement that ends the session, the step, its status and code */
    public static function writes(): iterable
    {
        $endings = [
            'the account was closed, and the company stays' => 'DELETE FROM customer_account WHERE id = ?',
            'staff deactivated the account'                 => "UPDATE customer_account SET status = 'deactivated', security_version = security_version + 1 WHERE id = ?",
            'the sessions were ended'                       => 'UPDATE customer_account SET security_version = security_version + 1 WHERE id = ?',
        ];
        // Whoever asks for the password answers like for a wrong one, and a link like a used one; neither tells more.
        $steps = [
            'me'                => [401, 'sign_in_required'],
            'addresses'         => [401, 'sign_in_required'],
            'addresses/change'  => [401, 'sign_in_required'],
            'addresses/default' => [401, 'sign_in_required'],
            'addresses/remove'  => [401, 'sign_in_required'],
            'contacts'          => [401, 'sign_in_required'],
            'contacts/change'   => [401, 'sign_in_required'],
            'contacts/remove'   => [401, 'sign_in_required'],
            'devices/end'       => [401, 'sign_in_required'],
            'devices/others'    => [401, 'sign_in_required'],
            'export'            => [401, 'sign_in_required'],
            'comments'          => [403, null],
            'step-up'           => [422, 'validation'],
            'change-password'   => [422, 'validation'],
            'email'             => [422, 'validation'],
            'email/confirm'     => [410, 'link_invalid'],
            'close'             => [422, 'validation'],
        ];

        foreach ($endings as $name => $ending) {
            foreach ($steps as $step => [$status, $code]) {
                yield $step . ', ' . $name => [$ending, $step, $status, $code];
            }
        }
    }

    #[DataProvider('writes')]
    public function testAStepWhoseSessionEndedBeforeTheLockChangesNothing(string $ending, string $step, int $status, ?string $code): void
    {
        self::customerSignIn($this->client, self::EMAIL);
        // Prepare the addresses before a colleague makes the shared book read-only.
        $act = $this->step($step);
        self::personBeside($this->carla['customer'], 'bruno@example.org', 'active');
        $after = [];
        $this->meanwhile = function () use ($ending, &$after): void {
            self::assertSame(1, self::db()->executeStatement($ending, [$this->carla['account']]));
            $after = $this->everything();
        };
        $refused = $act();
        self::assertNull($this->meanwhile, 'The session ended at the lock.');
        self::assertSame([$status, $code], [$refused->getStatusCode(), $refused->toArray(false)['code'] ?? null]);
        self::assertSame($after, $this->everything(), 'Nothing happened but the ending.');
    }

    /** The worker has nobody to refuse: it sends nothing. */
    public function testTheWorkerSendsNoLinkUnderTheLockOfTheFormerCustomer(): void
    {
        self::customerForgot($this->client, self::EMAIL);
        $this->meanwhile = $this->move;
        self::handleResetRequests();
        self::assertNull($this->meanwhile);
        self::assertSame([[], []], [self::mailsOf('password-reset'), self::openLinks((string) $this->carla['account'])]);
    }

    /** @return iterable<string, array{string, string}> what happens to her, and whether before the lock or right before the write */
    public static function changes(): iterable
    {
        $changes = [
            'she confirms a new address'      => "UPDATE customer_person SET email = 'new@example.org' WHERE email = '" . self::EMAIL . "'",
            'the customer goes to the trash'  => "UPDATE customer SET status = 'trash', trashed_at = '2031-03-01 10:00:00'",
            'she belongs to another customer' => "UPDATE customer_person SET customer_id = (SELECT o.customer_id FROM (SELECT customer_id FROM customer_person WHERE email = 'other@example.org') o) WHERE email = '" . self::EMAIL . "'",
            'staff deactivate her account'    => "UPDATE customer_account SET status = 'deactivated', security_version = security_version + 1",
            'her password changes'            => "UPDATE customer_account SET password_hash = 'of today', security_version = security_version + 1",
        ];

        foreach ($changes as $name => $change) {
            yield $name . ', before the lock' => [$change, 'lock'];

            yield $name . ', before the write' => [$change, 'write'];
        }
    }

    /** R-31-121: the command starts from an address and gives the password to whoever holds it when it is written, or to nobody. */
    #[DataProvider('changes')]
    public function testTheConsoleGivesNoPasswordOnTheGroundsOfAnOldLook(string $change, string $moment): void
    {
        $account = static fn (): array => self::db()->fetchAllAssociative('SELECT * FROM customer_account ORDER BY id');
        $after = [];
        $meanwhile = function () use ($change, $account, &$after): void {
            self::db()->executeStatement($change);
            $after = $account();
        };

        if ('lock' === $moment) {
            $this->meanwhile = $meanwhile;
        } else {
            self::assertInstanceOf(PersonKernel::class, self::$kernel);
            self::$kernel->statementFault()->reach(['~^UPDATE customer_account SET password_hash = [?]~'], $meanwhile);
        }
        [$code, $answer] = self::grantAccount(self::EMAIL, 'another horse battery staple');
        self::assertNotSame([], $after, 'It happened in between.');

        if (str_contains($change, "'of today'") && 'lock' === $moment) {
            // Whoever holds the address is still the same, so the command does what it is asked for.
            self::assertSame([0, '{"status":"updated"}'], [$code, $answer]);

            return;
        }
        self::assertSame([1, str_contains($change, 'deactivated') && 'lock' === $moment ? '{"status":"deactivated"}' : '{"status":"unknown_customer"}'], [$code, $answer]);
        self::assertSame($after, $account(), 'No account got the password.');
    }

    /** @param array<mixed> $options */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new PersonKernel('test', true);
    }

    /** The request of a step, with everything read that it needs from before. */
    private function step(string $step): \Closure
    {
        $links = ['reset' => self::linkOf((string) $this->carla['account'], LinkPurpose::Reset), 'email/confirm' => self::linkOf((string) $this->carla['account'], LinkPurpose::EmailChange, newEmail: 'new@example.org')];
        $postal = ['lastName' => 'Customer', 'street' => 'Home Street 1', 'postalCode' => '41542', 'city' => 'Dormagen', 'country' => 'DE'];
        $version = fn (): int => $this->client->request('GET', '/api/customer/addresses')->toArray()['version'];
        // The second one is no default yet, so choosing it would change something.
        $address = str_starts_with($step, 'addresses/') ? array_map(fn (int $_): string => $this->post('/api/customer/addresses', ['version' => $version()] + $postal)->toArray()['id'], [1, 2])[1] : '';
        $listed = fn (): int => $this->client->request('GET', '/api/customer/contacts')->toArray()['version'];
        $contact = str_starts_with($step, 'contacts/') ? $this->post('/api/customer/contacts', ['version' => $listed(), 'of' => 'person', 'kind' => 'mobile', 'value' => '+49 170 1234567'])->toArray()['id'] : '';
        $device = str_starts_with($step, 'devices/') ? $this->otherDevice() : '';

        return match ($step) {
            'login'             => fn (): ResponseInterface => self::customerSignIn($this->client, self::EMAIL),
            'step-up'           => fn (): ResponseInterface => $this->post('/api/customer/login/confirm', ['password' => self::CUSTOMER_PASSWORD]),
            'change-password'   => fn (): ResponseInterface => $this->post('/api/customer/change-password', ['currentPassword' => self::CUSTOMER_PASSWORD, 'newPassword' => 'another horse battery staple']),
            'email'             => fn (): ResponseInterface => $this->post('/api/customer/email', ['newEmail' => 'free@example.org', 'password' => self::CUSTOMER_PASSWORD]),
            'email/confirm'     => fn (): ResponseInterface => $this->post('/api/customer/email/confirm', ['token' => $links[$step], 'hp' => ''] + get_object_vars(self::getContainer()->get(FormTokens::class)->issue(FormTokens::EMAIL_CHANGE))),
            'reset'             => fn (): ResponseInterface => self::customerReset($this->client, $links[$step]),
            'close'             => fn (): ResponseInterface => $this->post('/api/customer/close', ['password' => self::CUSTOMER_PASSWORD]),
            'addresses'         => fn (): ResponseInterface => $this->post('/api/customer/addresses', ['version' => $version()] + $postal),
            'addresses/change'  => fn (): ResponseInterface => $this->send('PATCH', '/api/customer/addresses/' . $address, ['version' => $version(), 'street' => 'Taken Street 9'] + $postal),
            'addresses/default' => fn (): ResponseInterface => $this->post('/api/customer/addresses/' . $address . '/default', ['version' => $version(), 'for' => ['billing']]),
            'addresses/remove'  => fn (): ResponseInterface => $this->send('DELETE', '/api/customer/addresses/' . $address, ['version' => $version()]),
            'contacts'          => fn (): ResponseInterface => $this->post('/api/customer/contacts', ['version' => $listed(), 'of' => 'person', 'kind' => 'mobile', 'value' => '+49 170 7654321']),
            'contacts/change'   => fn (): ResponseInterface => $this->send('PATCH', '/api/customer/contacts/' . $contact, ['version' => $listed(), 'value' => '+49 170 0000000']),
            'contacts/remove'   => fn (): ResponseInterface => $this->send('DELETE', '/api/customer/contacts/' . $contact, ['version' => $listed()]),
            'devices/end'       => fn (): ResponseInterface => $this->post('/api/customer/devices/' . $device . '/end', []),
            'devices/others'    => fn (): ResponseInterface => $this->post('/api/customer/devices/end-others', []),
            'export'            => fn (): ResponseInterface => $this->client->request('GET', '/api/customer/export'),
            'comments'          => fn (): ResponseInterface => $this->post('/api/customer/comments', ['message' => 'Hello']),
            'me'                => fn (): ResponseInterface => $this->send('PATCH', '/api/customer/me', ['version' => $this->client->request('GET', '/api/customer/me')->toArray()['version'], 'firstName' => 'Karla', 'customer' => ['kind' => 'company', 'companyName' => 'Taken over Ltd']]),
            'deactivate'        => fn (): ResponseInterface => self::staffPost($this->client, $this->path() . '/deactivate', ['version' => 1]),
            'end-sessions'      => fn (): ResponseInterface => self::staffPost($this->client, $this->path() . '/end-sessions', []),
            default             => throw new \LogicException($step),
        };
    }

    private function path(): string
    {
        return $this->carla['customer'] . '/persons/' . $this->carla['person'];
    }

    /** @param array<string, mixed> $body */
    private function post(string $path, array $body): ResponseInterface
    {
        return $this->send('POST', $path, $body);
    }

    /** @param array<string, mixed> $body */
    private function send(string $method, string $path, array $body): ResponseInterface
    {
        $type = 'PATCH' === $method ? 'application/merge-patch+json' : 'application/json';

        return $this->client->request($method, $path, ['headers' => ['Origin' => self::SITE, 'Content-Type' => $type], 'body' => json_encode((object) $body, \JSON_THROW_ON_ERROR)]);
    }

    /** A second browser in which she is signed in. */
    private function otherDevice(): string
    {
        $row = self::db()->fetchAssociative('SELECT * FROM remember_device WHERE user_id = ?', [$this->carla['account']]);
        self::assertIsArray($row);
        $id = Uuid::v7()->toRfc4122();
        self::db()->insert('remember_device', ['id' => $id, 'series' => null] + $row);

        return $id;
    }

    /** @return array<string, list<array<string, mixed>>> every row but the ones a request writes about itself */
    private function everything(): array
    {
        $rows = [];

        foreach (array_diff(self::allTables(self::db()), ['customer_session', 'rate_limit_states', 'lock_keys']) as $table) {
            $rows[$table] = TableSnapshot::table(self::db(), $table);
        }

        return $rows;
    }

    /** @return list<mixed> what the steps would change, without the customer the person belongs to */
    private function rows(): array
    {
        return [
            self::db()->fetchAllAssociative('SELECT * FROM customer ORDER BY id'),
            TableSnapshot::table(self::db(), 'customer_address'),
            self::db()->fetchAllAssociative('SELECT id, email, first_name, last_name FROM customer_person ORDER BY id'),
            self::db()->fetchAllAssociative('SELECT * FROM customer_account ORDER BY id'),
            self::openLinks((string) $this->carla['account']),
            (int) self::db()->fetchOne('SELECT COUNT(*) FROM remember_device'),
            self::db()->fetchFirstColumn('SELECT occasion FROM mail_intent ORDER BY occasion'),
        ];
    }
}
