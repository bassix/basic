<?php

declare(strict_types=1);

namespace App\Tests\Functional\Identity;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Identity\Domain\Profile;
use App\Core\Site\Infrastructure\Persistence\OperatorSeeder;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\StaffAccounts;
use PHPUnit\Framework\Attributes\Group;

#[Group('critical')]
final class StaffPagingTest extends ApiTestCase
{
    use StaffAccounts;

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    public function testServerWindowFollowsSearchAndStateAndKeepsFullViewCounts(): void
    {
        $client = self::createClient([], ['headers' => ['Accept' => 'application/json']]);
        self::getContainer()->get(SettingsSeeder::class)->seed();
        self::getContainer()->get(OperatorSeeder::class)->seed();
        $admin = self::staff('operator@example.invalid');

        for ($i = 0; $i < 24; ++$i) {
            self::staff(sprintf('page-%02d@example.invalid', $i), profiles: [Profile::Contact]);
        }
        self::staff('page-trashed@example.invalid', 'trash', [Profile::Contact]);
        self::signInAs($client, $admin);
        $url = '/api/admin/users?q=page-&sort=email&direction=asc';
        $response = $client->request('GET', $url . '&page=2&size=20');
        self::assertSame(200, $response->getStatusCode());
        self::assertStringContainsString('no-store', $response->getHeaders()['cache-control'][0]);
        $page = $response->toArray();
        self::assertSame([24, 2, 2, 20, 4], [$page['total'], $page['page'], $page['pages'], $page['size'], count($page['items'])]);
        self::assertSame('page-20@example.invalid', $page['items'][0]['email']);
        self::assertSame(['all' => 24, 'active' => 24, 'pending' => 0, 'deactivated' => 0, 'trash' => 1], $page['counts']);

        foreach ([20, 25, 50, 100] as $size) {
            $first = $client->request('GET', $url . '&page=1&size=' . $size)->toArray();
            self::assertSame(min($size, 24), count($first['items']));
        }
        $trash = $client->request('GET', $url . '&status=trash&page=1&size=20')->toArray();
        self::assertSame([1, 'page-trashed@example.invalid'], [$trash['total'], $trash['items'][0]['email']]);
        self::assertSame([], $client->request('GET', $url . '&page=999999&size=100')->toArray()['items']);
        $legacy = $client->request('GET', $url . '&includeTrash=1')->toArray();
        self::assertSame(['items'], array_keys($legacy));
        self::assertCount(25, $legacy['items'], 'Existing unpaged directory callers retain the complete result.');
        self::assertStringNotContainsString('passwordHash', $response->getContent());
        self::assertStringNotContainsString('securityVersion', $response->getContent());

        foreach (['size=0', 'size=10', 'size=101', 'size=020', 'size=20.0', 'size[]=20', 'size=20&page=0', 'size=20&page=1000000', 'size=20&sort=wrong', 'size=20&direction=wrong', 'size=20&sort[]=name'] as $invalid) {
            self::assertSame(422, $client->request('GET', '/api/admin/users?' . $invalid)->getStatusCode(), $invalid);
        }
        self::signInAs($client, self::staff('editor@example.invalid', profiles: [Profile::Editorial]));
        self::assertSame(403, $client->request('GET', $url . '&size=20')->getStatusCode());
    }
    public function testEqualSortValuesDoNotDuplicateOrLoseRowsAcrossWindowsAndProfileCountsStayFiltered(): void
    {
        $client = self::createClient([], ['headers' => ['Accept' => 'application/json']]);
        $admin = self::staff('operator@example.invalid');
        $ids = [];

        for ($i = 0; $i < 26; ++$i) {
            $ids[] = self::staff(sprintf('stable-%02d@example.invalid', $i), profiles: [Profile::Contact]);
        }
        self::staff('stable-editor@example.invalid', profiles: [Profile::Editorial]);
        self::signInAs($client, $admin);
        sort($ids);

        foreach (['created', 'name', 'state', 'lastLogin'] as $sort) {
            self::db()->executeStatement('UPDATE app_user SET display_name = ? WHERE email LIKE ?', ['Same name', 'stable-%']);
            $url = '/api/admin/users?q=stable-&profile=ROLE_CONTACT&size=20&sort=' . $sort;
            $first = $client->request('GET', $url . '&page=1')->toArray();
            $second = $client->request('GET', $url . '&page=2')->toArray();
            self::assertSame($ids, array_merge(array_column($first['items'], 'id'), array_column($second['items'], 'id')), $sort);
            self::assertSame(26, $second['counts']['all']);
        }
    }

    public function testLiteralSearchAndEngineNativeNameCaseFolding(): void
    {
        $client = self::createClient([], ['headers' => ['Accept' => 'application/json']]);
        $admin = self::staff('operator@example.invalid');
        $id = self::staff('literal@example.invalid', profiles: [Profile::Contact]);
        self::db()->executeStatement('UPDATE app_user SET display_name = ? WHERE id = ?', ['MÜLLER 50%_! Alpha', $id]);
        self::signInAs($client, $admin);

        foreach (['50%_!', 'alpha', 'LITERAL@'] as $search) {
            $page = $client->request('GET', '/api/admin/users?size=20&q=' . rawurlencode($search))->toArray();
            self::assertSame([$id], array_column($page['items'], 'id'), $search);
        }

        foreach (['50X', '50%X'] as $search) {
            self::assertSame(0, $client->request('GET', '/api/admin/users?size=20&q=' . rawurlencode($search))->toArray()['total'], $search);
        }
        $sqlite = self::db()->getDatabasePlatform() instanceof \Doctrine\DBAL\Platforms\SQLitePlatform;
        self::assertSame($sqlite ? 0 : 1, $client->request('GET', '/api/admin/users?size=20&q=' . rawurlencode('müller'))->toArray()['total']);
    }

}
