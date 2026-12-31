<?php

declare(strict_types=1);

namespace App\Tests\Functional\CustomerAccount;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\CustomerAccounts;
use App\Tests\Support\CustomerLinks;
use App\Tests\Support\CustomerRegistrations;
use App\Tests\Support\PersonKernel;
use App\Tests\Support\SpyPasswordHasher;
use App\Tests\Support\StaffAccounts;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Contracts\HttpClient\ResponseInterface;

#[Group('critical')]
final class CustomerAccountPagesTest extends ApiTestCase
{
    use CustomerAccounts;
    use CustomerLinks;
    use CustomerRegistrations;
    use StaffAccounts;

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    private Client $client;

    #[\Override]
    protected function setUp(): void
    {
        $this->client = self::createClient([], ['headers' => ['Accept' => 'application/json']]);
        $this->client->disableReboot();
        self::getContainer()->set(PasswordHasher::class, new SpyPasswordHasher());
        self::getContainer()->get(SettingsSeeder::class)->seed();
        self::customerAreaOn();
        self::registrationMode('invitation');
        self::signInAs($this->client, self::staff('operator@example.org'));
    }

    public function testWithoutPagesStaffCanEditButCannotInvite(): void
    {
        ['customer' => $guest] = self::customerWith('guest@example.org', null);
        ['customer' => $id] = self::customerWith('invited@example.org', 'invited');
        $list = $this->client->request('GET', '/api/admin/customers')->toArray();
        self::assertFalse($list['customerAccountPages']);
        self::assertContains($id, array_column($list['items'], 'id'));

        $before = self::everything();

        foreach ([
            'invitations'                        => ['mainPerson' => ['email' => 'new@example.org']],
            self::mainOf($guest) . '/invite'     => ['version' => 1, 'share' => true],
            self::mainOf($id) . '/invite/resend' => ['version' => 1],
        ] as $route => $body) {
            $response = self::staffPost($this->client, $route, $body);
            self::assertSame([409, 'customer_pages_unavailable'], [$response->getStatusCode(), $response->toArray(false)['code']], $route);
            self::assertSame('customer_pages_unavailable', $response->toArray(false)['type'], $route);
            self::assertSame($before, self::everything(), $route);
            self::assertSame([], self::mailsOf('account-invitation'));
        }

        $person = $this->patch($id, ['version' => 1, 'mainPerson' => ['email' => 'correct@example.org']])->toArray()['mainPerson'];
        self::assertSame(['invited', 'correct@example.org', 'Carla'], [$person['account'], $person['email'], $person['firstName']]);
        self::assertSame([], self::everything()['mail_intent']);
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
}
