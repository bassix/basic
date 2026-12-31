<?php

declare(strict_types=1);

namespace App\Tests\Support;

use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\CustomerAccount\Application\GrantCustomerAccount;
use App\Core\CustomerAccount\Presentation\Console\GrantCustomerAccountCommand;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Identity\Domain\PlainPassword;
use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Application\ModuleStates;
use App\Core\Shared\Module\ModuleRegistry;
use Doctrine\DBAL\Connection;
use Symfony\Component\Console\Output\BufferedOutput;
use Symfony\Component\Uid\Uuid;
use Symfony\Contracts\HttpClient\ResponseInterface;

/**
 * Customers with a person who signs in, and the sign-in request of the customer area. Rows are written directly, so a
 * test starts from any state, also from one that no route of today creates: a second person of one customer (#2860).
 */
trait CustomerAccounts
{
    use FormTokenHelpers;

    private const string CUSTOMER_PASSWORD = 'customer horse battery staple';

    private const string SITE = 'http://localhost';

    /** Switches the customer area on; it is available only in the person kernels and off by default (R-31-69). */
    private static function customerAreaOn(bool $on = true): void
    {
        self::getContainer()->get(ModuleStates::class)->save(ModuleRegistry::CUSTOMER_ACCOUNT, $on);
    }

    /**
     * A private customer with its one person. The three ids are three values (R-31-118).
     *
     * @param 'invited'|'active'|'deactivated'|'closed'|null $account null for a guest without a sign-in; `closed` is a
     *                                                                state this version does not know
     *
     * @return array{customer: string, person: string, account: ?string}
     */
    private static function customerWith(string $email, ?string $account = 'active', string $status = 'active', ?string $firstName = 'Carla', ?string $lastName = 'Customer'): array
    {
        $db = self::getContainer()->get(Connection::class);
        $customer = Uuid::v7()->toRfc4122();
        $at = '2031-03-01 10:00:00';
        $db->insert('customer', ['id' => $customer, 'kind' => 'person', 'source' => 'customer', 'status' => $status, 'trashed_at' => 'trash' === $status ? $at : null, 'revision' => 1, 'created_at' => $at, 'updated_at' => $at]);
        $person = self::personOf($customer, $email, $firstName, $lastName, $at);
        $db->update('customer', ['main_person_id' => $person], ['id' => $customer]);

        return ['customer' => $customer, 'person' => $person, 'account' => self::accountOf($person, $account)];
    }

    /**
     * A second person of a customer that has one. Only a company has several (R-31-111), so a private customer becomes
     * one here; its revision stays. The new person is the younger one beside the main person; with `$first` it is the
     * older one and the main person, so a test runs in both orders.
     *
     * @param 'invited'|'active'|'deactivated'|'closed'|null $account as above
     *
     * @return array{customer: string, person: string, account: ?string}
     */
    private static function personBeside(string $customer, string $email, ?string $account = null, bool $first = false, ?string $firstName = 'Bruno', ?string $lastName = 'Beside'): array
    {
        $db = self::getContainer()->get(Connection::class);
        $person = self::personOf($customer, $email, $firstName, $lastName, $first ? '2031-02-01 10:00:00' : '2031-03-02 10:00:00');
        $db->update('customer', ['kind' => 'company', 'company_name' => 'Beside Ltd'] + ($first ? ['main_person_id' => $person] : []), ['id' => $customer]);

        return ['customer' => $customer, 'person' => $person, 'account' => self::accountOf($person, $account)];
    }

    private static function personOf(string $customer, string $email, ?string $firstName, ?string $lastName, string $at): string
    {
        $id = Uuid::v7()->toRfc4122();
        self::getContainer()->get(Connection::class)->insert('customer_person', ['id' => $id, 'customer_id' => $customer, 'email' => $email, 'first_name' => $firstName, 'last_name' => $lastName, 'locale' => 'en', 'profile_source' => 'customer', 'created_at' => $at, 'updated_at' => $at]);

        return $id;
    }

    /** @param 'invited'|'active'|'deactivated'|'closed'|null $state */
    private static function accountOf(string $person, ?string $state): ?string
    {
        if (null === $state) {
            return null;
        }
        $id = Uuid::v7()->toRfc4122();
        $hash = 'invited' === $state ? null : self::getContainer()->get(PasswordHasher::class)->hash(PlainPassword::fromString(self::CUSTOMER_PASSWORD));
        self::getContainer()->get(Connection::class)->insert('customer_account', ['id' => $id, 'person_id' => $person, 'password_hash' => $hash, 'status' => $state, 'security_version' => 1, 'version' => 1, 'created_at' => '2031-03-01 10:00:00']);

        return $id;
    }

    /** @param array<string, mixed> $override body members to replace or add, for example another form token */
    private static function customerSignIn(Client $client, string $email, string $password = self::CUSTOMER_PASSWORD, array $override = [], string $path = '/api/customer/login'): ResponseInterface
    {
        $now = self::now();

        return $client->request('POST', $path, [
            'headers' => ['Origin' => self::SITE, 'Content-Type' => 'application/json'],
            'json'    => $override + ['email' => $email, 'password' => $password, 'hp' => ''] + self::forge($now, $now, 'account-login'),
        ]);
    }

    /**
     * Runs `app:customer:grant-account` with the password on its standard input.
     *
     * @return array{0: int, 1: string} exit code and the one output line
     */
    private static function grantAccount(string $email, string $password, string $environment = 'test', bool $confirm = false): array
    {
        $stdin = fopen('php://memory', 'r+');

        if (false === $stdin) {
            throw new \RuntimeException('No memory stream.');
        }
        fwrite($stdin, $password . "\n");
        rewind($stdin);
        $output = new BufferedOutput();
        $command = new GrantCustomerAccountCommand(self::getContainer()->get(GrantCustomerAccount::class), self::getContainer()->get(ModuleGate::class), $environment, $stdin);
        $code = $command($output, $email, $confirm);
        fclose($stdin);

        return [$code, trim($output->fetch())];
    }

    private static function customerSignOut(Client $client): ResponseInterface
    {
        return $client->request('POST', '/api/customer/logout', ['headers' => ['Origin' => self::SITE, 'Content-Type' => 'application/json'], 'body' => '{}']);
    }

    /**
     * One session row as the database holds it, for "unchanged in data, time and existence" (AK-31-03).
     *
     * @return array{data: string, lifetime: int, time: int}|null
     */
    private static function sessionRow(string $table, string $id): ?array
    {
        $row = self::getContainer()->get(Connection::class)->fetchAssociative('SELECT sess_data, sess_lifetime, sess_time FROM ' . $table . ' WHERE sess_id = ?', [$id]);

        if (false === $row) {
            return null;
        }
        $data = \is_resource($row['sess_data']) ? stream_get_contents($row['sess_data']) : $row['sess_data'];

        return ['data' => (string) $data, 'lifetime' => (int) $row['sess_lifetime'], 'time' => (int) $row['sess_time']];
    }

    private static function sessions(string $table): int
    {
        return (int) self::getContainer()->get(Connection::class)->fetchOne('SELECT COUNT(*) FROM ' . $table);
    }
}
