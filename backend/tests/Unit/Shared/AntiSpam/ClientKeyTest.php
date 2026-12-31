<?php

declare(strict_types=1);

namespace App\Tests\Unit\Shared\AntiSpam;

use App\Core\Shared\Application\AntiSpam\ClientKey;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class ClientKeyTest extends TestCase
{
    private const string SECRET = 'unit-test-secret-0123456789';

    public function testTheHashIsAnHmacOfTheNormalizedClientNeverTheAddress(): void
    {
        $keys = new ClientKey(self::SECRET);

        self::assertSame(hash_hmac('sha256', 'client|203.0.113.9', self::SECRET), $keys->hash('203.0.113.9'));
        self::assertStringNotContainsString('203.0.113.9', $keys->hash('203.0.113.9'));
        self::assertNotSame($keys->hash('203.0.113.9'), new ClientKey('another-secret-0123456789')->hash('203.0.113.9'));
        self::assertNotSame($keys->hash('203.0.113.9'), $keys->hash('203.0.113.10'));
    }

    #[DataProvider('sameNetwork')]
    public function testAddressesOfOneNetworkShareOneKey(string $a, string $b): void
    {
        $keys = new ClientKey(self::SECRET);

        self::assertSame($keys->hash($a), $keys->hash($b));
    }

    /** @return iterable<string, array{string, string}> */
    public static function sameNetwork(): iterable
    {
        yield 'IPv6 inside one /64' => ['2001:db8:1:2:3::4', '2001:db8:1:2:ffff:ffff:ffff:ffff'];

        yield 'IPv6 notations' => ['2001:DB8:0:0::1', '2001:db8::2'];

        yield 'IPv4-mapped IPv6 and IPv4' => ['::ffff:198.51.100.7', '198.51.100.7'];
    }

    public function testDifferentNetworksAndMalformedClientsKeepSeparateKeys(): void
    {
        $keys = new ClientKey(self::SECRET);

        self::assertNotSame($keys->hash('2001:db8:1:2::1'), $keys->hash('2001:db8:1:3::1'));
        self::assertNotSame($keys->hash('198.51.100.7'), $keys->hash('198.51.100.8'));
        self::assertSame('not-an-address', $keys->network('not-an-address'));
        self::assertSame('', $keys->network(''));
        self::assertSame('20010db800010002/64', $keys->network('2001:db8:1:2::1'));
    }

    public function testTheEmailKeyIsCaseInsensitiveAndTrimmedButKeepsPlusAndDots(): void
    {
        $keys = new ClientKey(self::SECRET);

        self::assertSame($keys->emailKey('Visitor@Example.org'), $keys->emailKey(' visitor@example.org '));
        self::assertNotSame($keys->emailKey('visitor@example.org'), $keys->emailKey('visitor+1@example.org'));
        self::assertNotSame($keys->emailKey('vi.sitor@example.org'), $keys->emailKey('visitor@example.org'));
        self::assertStringNotContainsString('example', $keys->emailKey('visitor@example.org'));
    }
}
