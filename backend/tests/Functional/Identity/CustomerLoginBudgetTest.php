<?php

declare(strict_types=1);

namespace App\Tests\Functional\Identity;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Identity\Domain\Profile;
use App\Tests\Support\ProbeKernel;
use App\Tests\Support\StaffAccounts;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\HttpKernel\KernelInterface;

#[Group('critical')]
final class CustomerLoginBudgetTest extends ApiTestCase
{
    use StaffAccounts;

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    /** @return iterable<string, array{string, string}> */
    public static function entries(): iterable
    {
        yield 'website cannot lock admin' => ['account-login', 'login'];

        yield 'admin cannot lock website' => ['login', 'account-login'];
    }

    #[DataProvider('entries')]
    public function testLockingOneEntryLeavesTheOtherEntryUsable(string $locked, string $other): void
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();
        $id = self::staff('mixed@example.org', profiles: [Profile::Admin, Profile::Customer]);
        $request = static fn (
            string $entry,
            string $password
        ): \Symfony\Contracts\HttpClient\ResponseInterface => $client->request(
            'POST',
            '/api/login',
            [
                'headers' => [
                    'Origin'       => 'http://localhost',
                    'Content-Type' => 'application/json',
                ],
                'json' => [
                    'email'    => 'mixed@example.org',
                    'password' => $password,
                    'hp'       => '',
                ] + self::forge(
                    self::now(),
                    self::now(),
                    $entry
                ),
            ]
        );

        for ($i = 0; $i < 5; ++$i) {
            self::assertSame(401, $request($locked, 'incorrect password')->getStatusCode());
        }
        $blocked = $request($locked, self::PASSWORD);
        self::assertSame(429, $blocked->getStatusCode());
        self::assertSame('rate_limited', $blocked->toArray(false)['code']);
        self::assertArrayHasKey('retry-after', $blocked->getHeaders(false));
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM app_session'));
        self::assertSame($id, $request($other, self::PASSWORD)->toArray()['id']);
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM app_session'));
        self::assertSame(200, $client->request('GET', '/api/admin/users')->getStatusCode(), 'The website session of a mixed account can use its staff rights.');
    }

    /** @param array<mixed> $options */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new ProbeKernel('test', false);
    }
}
