<?php

declare(strict_types=1);

namespace App\Tests\Functional\Identity;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Identity\Domain\Profile;
use App\Tests\Support\StaffAccounts;
use PHPUnit\Framework\Attributes\Group;

#[Group('critical')]
final class CustomerStaffBoundaryTest extends ApiTestCase
{
    use StaffAccounts;

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    public function testUsersListsAndCountsExcludeCustomerOnlyAccountsInEveryState(): void
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $admin = self::staff('admin@example.org');
        $mixed = self::staff('mixed@example.org', profiles: [Profile::Contact, Profile::Customer]);

        foreach (['active', 'pending', 'deactivated', 'trash'] as $status) {
            self::staff('customer-' . $status . '@example.org', $status, [Profile::Customer]);
        }
        self::signInAs($client, $admin);

        foreach (['', '?includeTrash=1', '?status=active', '?q=example.org'] as $query) {
            $items = $client->request('GET', '/api/admin/users' . $query)->toArray()['items'];
            self::assertSame([$admin, $mixed], array_column($items, 'id'));
        }
        $page = $client->request('GET', '/api/admin/users?page=1&size=20&includeTrash=1')->toArray();
        self::assertSame(2, $page['total']);
        self::assertSame(['all' => 2, 'active' => 2, 'pending' => 0, 'deactivated' => 0, 'trash' => 0], $page['counts']);
        self::assertSame([], $client->request('GET', '/api/admin/users?page=1&size=20&q=customer')->toArray()['items']);
        self::assertSame([], $client->request('GET', '/api/admin/users?status=trash')->toArray()['items']);
    }

    public function testExistingStaffEndpointsRefuseTheCustomerProfileWithoutChangingRowsOrQueuingMail(): void
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $admin = self::staff('admin@example.org');
        $target = self::staff('staff@example.org', profiles: [Profile::Contact]);
        self::signInAs($client, $admin);
        $before = self::db()->fetchAllAssociative('SELECT * FROM app_user ORDER BY id');

        foreach ([['ROLE_CUSTOMER'], ['ROLE_CONTACT', 'ROLE_CUSTOMER']] as $profiles) {
            foreach (['PATCH' => '/api/admin/users/' . $target . '/profiles', 'POST' => '/api/admin/users/invitations'] as $method => $path) {
                $body = ['profiles' => $profiles] + ('POST' === $method ? ['email' => 'new@example.org', 'locale' => 'en'] : []);
                $response = $client->request(
                    $method,
                    $path,
                    [
                        'headers' => [
                            'Origin'       => 'http://localhost',
                            'Content-Type' => 'application/json',
                        ],
                        'json' => $body,
                    ]
                );
                self::assertSame(422, $response->getStatusCode());
                self::assertContains(['field' => 'profiles', 'code' => 'invalid'], $response->toArray(false)['violations']);
                self::assertSame($before, self::db()->fetchAllAssociative('SELECT * FROM app_user ORDER BY id'));
                self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM mail_intent'));
            }
        }
    }
}
