<?php

declare(strict_types=1);

namespace App\Tests\Functional\Identity;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Identity\Domain\Profile;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\StaffAccounts;
use PHPUnit\Framework\Attributes\DataProvider;

/** The user list filters by name or address, profile and status; bad filters are refused and 403 stays without data. */
final class StaffListFilterTest extends ApiTestCase
{
    use StaffAccounts;

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    public function testWithoutFiltersEveryAccountIsListed(): void
    {
        $client = $this->signedIn();

        self::assertSame(['admin@example.org', 'anna@example.org', 'ben@example.org'], $this->emails($client, ''));
    }

    public function testSearchMatchesAddressAndNameCaseInsensitively(): void
    {
        $client = $this->signedIn();

        self::assertSame(['anna@example.org'], $this->emails($client, '?q=ANNA'));
        self::assertSame(['ben@example.org'], $this->emails($client, '?q=' . rawurlencode('  Ben@ ')));
        self::assertSame(['admin@example.org', 'anna@example.org', 'ben@example.org'], $this->emails($client, '?q=example.org'));
    }

    public function testSearchIsPlainTextNotAPattern(): void
    {
        $client = $this->signedIn();

        self::assertSame([], $this->emails($client, '?q=' . rawurlencode('%')));
        self::assertSame([], $this->emails($client, '?q=' . rawurlencode("' OR 1=1 --")));
        self::assertSame([], $this->emails($client, '?q=' . rawurlencode('.*')));
    }

    public function testProfileAndStatusNarrowTheListAndCombine(): void
    {
        $client = $this->signedIn();

        self::assertSame(['anna@example.org'], $this->emails($client, '?profile=ROLE_CONTACT'));
        self::assertSame(['ben@example.org'], $this->emails($client, '?status=pending'));
        self::assertSame(['admin@example.org', 'anna@example.org'], $this->emails($client, '?status=active'));
        self::assertSame([], $this->emails($client, '?status=active&profile=ROLE_EDITORIAL'));
        self::assertSame(['anna@example.org'], $this->emails($client, '?status=active&profile=ROLE_CONTACT&q=anna'));
    }

    /** @return iterable<string, array{string}> */
    public static function badFilters(): iterable
    {
        yield 'unknown profile' => ['?profile=ROLE_SUPER'];

        yield 'unknown status' => ['?status=gone'];

        yield 'array search' => ['?q[]=a'];

        yield 'too long search' => ['?q=[A-Za-z]'];
    }

    #[DataProvider('badFilters')]
    public function testBadFiltersAreRefused(string $query): void
    {
        $client = $this->signedIn();
        $query = str_replace('[A-Za-z]', str_repeat('a', 101), $query);

        self::assertSame(400, $client->request('GET', '/api/admin/users' . $query)->getStatusCode());
    }

    public function testStaffWithoutUsersReadGetNothing(): void
    {
        $client = $this->https();
        self::signInAs($client, self::staff('eva@example.org', profiles: [Profile::Contact]));

        self::assertSame(403, $client->request('GET', '/api/admin/users?q=anna')->getStatusCode());
    }

    private function https(): Client
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        self::getContainer()->get(SettingsSeeder::class)->seed();

        return $client;
    }

    private function signedIn(): Client
    {
        $client = $this->https();
        $admin = self::staff('admin@example.org');
        self::staff('anna@example.org', profiles: [Profile::Contact]);
        self::staff('ben@example.org', 'pending', [Profile::Editorial]);
        self::signInAs($client, $admin);

        return $client;
    }

    /** @return list<string> */
    private function emails(Client $client, string $query): array
    {
        $emails = array_map(static fn (array $item): string => $item['email'], $client->request('GET', '/api/admin/users' . $query)->toArray()['items']);
        sort($emails);

        return $emails;
    }
}
