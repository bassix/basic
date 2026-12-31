<?php

declare(strict_types=1);

namespace App\Tests\Functional\Identity;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Identity\Domain\Profile;
use App\Core\Shared\Application\ModuleStates;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\SpyPasswordHasher;
use App\Tests\Support\StaffAccounts;
use Monolog\Handler\TestHandler;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\Uid\Uuid;
use Symfony\Contracts\HttpClient\ResponseInterface;

/**
 * `PATCH /api/admin/users/{id}/profiles` takes away every profile the request leaves out. For the profile Customer
 * that erases the address book, so a missing name alone never does it (issue 2828): the request says
 * `removeCustomerAccess: true`, or it is refused with 409 `customer_access_removal`. While the module Customers is off
 * it is refused with 409 `customers_module_off` whatever the request says. A refusal changes nothing.
 */
#[Group('critical')]
final class CustomerAccessRemovalTest extends ApiTestCase
{
    use StaffAccounts;

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    private Client $client;

    private string $account;

    #[\Override]
    protected function setUp(): void
    {
        $this->client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $this->client->disableReboot();
        self::getContainer()->set(PasswordHasher::class, new SpyPasswordHasher());
        self::getContainer()->get(SettingsSeeder::class)->seed();
        self::getContainer()->get(ModuleStates::class)->save('customers', true);
        self::signInAs($this->client, self::staff('operator@example.org'));
        // A staff member who is a customer as well, with an address book of two addresses.
        $this->account = self::staff('both@example.org', profiles: [Profile::Contact, Profile::Customer]);
        $first = Uuid::v7()->toRfc4122();
        self::db()->insert('legacy_customer', ['user_id' => $this->account, 'revision' => Uuid::v7()->toRfc4122()]);

        foreach ([$first => 'Messweg 7', Uuid::v7()->toRfc4122() => 'Huettenstrasse 3'] as $id => $street) {
            self::db()->insert('legacy_customer_address', ['id' => $id, 'user_id' => $this->account, 'created_at' => '2031-03-04 09:00:00', 'postal' => json_encode(['street' => $street], \JSON_THROW_ON_ERROR)]);
        }
        self::db()->update('legacy_customer', ['default_id' => $first], ['user_id' => $this->account]);
    }

    /** @return iterable<string, array{bool, array<string, mixed>, string}> */
    public static function refused(): iterable
    {
        yield 'the profile is missing and the request says nothing' => [true, ['profiles' => ['ROLE_CONTACT']], 'customer_access_removal'];

        yield 'the profile is missing and the request says no' => [true, ['profiles' => ['ROLE_CONTACT'], 'removeCustomerAccess' => false], 'customer_access_removal'];

        yield 'the module is off and the request says nothing' => [false, ['profiles' => ['ROLE_CONTACT']], 'customers_module_off'];

        yield 'the module is off and the request says it on purpose' => [false, ['profiles' => ['ROLE_CONTACT'], 'removeCustomerAccess' => true], 'customers_module_off'];
    }

    /** @param array<string, mixed> $body */
    #[DataProvider('refused')]
    public function testAMissingProfileCustomerErasesNothing(bool $module, array $body, string $code): void
    {
        self::getContainer()->get(ModuleStates::class)->save('customers', $module);
        $before = $this->state();
        $response = $this->profiles($body);

        self::assertSame([409, $code], [$response->getStatusCode(), $response->toArray(false)['code'] ?? null], $response->getContent(false));
        self::assertSame($before, $this->state(), 'Nothing changed: profiles, security version, address book, addresses.');
        self::assertSame([2, 1], [$before['addresses'], $before['books']]);
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM mail_intent'));
        $logged = array_values(array_filter($this->securityLog(), static fn (array $context): bool => 'profiles_changed' === ($context['event'] ?? null)));
        self::assertSame([['failure', $code]], array_map(static fn (array $context): array => [$context['result'] ?? null, $context['reason'] ?? null], $logged), 'The refusal is in the security log, with its reason.');
    }

    public function testTheCustomerAccessIsTakenAwayOnPurpose(): void
    {
        $response = $this->profiles(['profiles' => ['ROLE_CONTACT'], 'removeCustomerAccess' => true]);

        self::assertSame(200, $response->getStatusCode(), $response->getContent(false));
        self::assertSame(['ROLE_CONTACT'], $response->toArray()['profiles']);
        self::assertSame(['profiles' => '["ROLE_CONTACT"]', 'version' => 2, 'books' => 0, 'addresses' => 0], $this->state(), 'The staff account stays; what was kept of the customer is erased.');
    }

    /** With the module off the staff profiles of such an account can still change: the profile Customer stays in the request. */
    public function testAChangeThatKeepsTheProfileCustomerNeedsNoWordAboutIt(): void
    {
        foreach ([true, false] as $module) {
            self::getContainer()->get(ModuleStates::class)->save('customers', $module);
            $profiles = $module ? ['ROLE_EDITORIAL', 'ROLE_CUSTOMER'] : ['ROLE_CONTACT', 'ROLE_CUSTOMER'];
            $response = $this->profiles(['profiles' => $profiles]);

            self::assertSame(200, $response->getStatusCode(), $response->getContent(false));
            self::assertEqualsCanonicalizing($profiles, $response->toArray()['profiles']);
            self::assertSame([1, 2], [$this->state()['books'], $this->state()['addresses']]);
        }
    }

    /** The word is a permission, never an order: it takes nothing away that the profiles keep. */
    public function testTheWordAloneTakesNothingAway(): void
    {
        $response = $this->profiles(['profiles' => ['ROLE_CONTACT', 'ROLE_CUSTOMER'], 'removeCustomerAccess' => true]);

        self::assertSame(200, $response->getStatusCode(), $response->getContent(false));
        self::assertSame(['profiles' => '["ROLE_CONTACT","ROLE_CUSTOMER"]', 'version' => 1, 'books' => 1, 'addresses' => 2], $this->state());
    }

    /** @return iterable<string, array{mixed}> */
    public static function notAWord(): iterable
    {
        yield 'a string' => ['true'];

        yield 'a number' => [1];

        yield 'null' => [null];

        yield 'a list' => [[true]];
    }

    #[DataProvider('notAWord')]
    public function testOnlyTrueOrFalseIsAWord(mixed $value): void
    {
        $before = $this->state();
        $response = $this->profiles(['profiles' => ['ROLE_CONTACT'], 'removeCustomerAccess' => $value]);

        self::assertSame(422, $response->getStatusCode(), $response->getContent(false));
        self::assertSame([['field' => 'removeCustomerAccess', 'code' => 'invalid']], $response->toArray(false)['violations'] ?? null);
        self::assertSame($before, $this->state());
    }

    /** @param array<string, mixed> $body */
    private function profiles(array $body): ResponseInterface
    {
        return $this->client->request('PATCH', '/api/admin/users/' . $this->account . '/profiles', [
            'headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'application/merge-patch+json'],
            'body'    => json_encode($body, \JSON_THROW_ON_ERROR),
        ]);
    }

    /** @return array{profiles: string, version: int, books: int, addresses: int} */
    private function state(): array
    {
        $row = self::db()->fetchAssociative('SELECT profiles, security_version FROM app_user WHERE id = ?', [$this->account]);
        self::assertIsArray($row);

        return [
            'profiles'  => str_replace(' ', '', (string) $row['profiles']),
            'version'   => (int) $row['security_version'],
            'books'     => (int) self::db()->fetchOne('SELECT COUNT(*) FROM legacy_customer WHERE user_id = ?', [$this->account]),
            'addresses' => (int) self::db()->fetchOne('SELECT COUNT(*) FROM legacy_customer_address WHERE user_id = ?', [$this->account]),
        ];
    }

    /** @return list<array<mixed>> the contexts of the security log */
    private function securityLog(): array
    {
        $handler = self::getContainer()->get('monolog.handler.main');
        self::assertInstanceOf(TestHandler::class, $handler);

        return array_values(array_map(static fn (\Monolog\LogRecord $record): array => $record->context, $handler->getRecords()));
    }
}
