<?php

declare(strict_types=1);

namespace App\Tests\Unit\Shared;

use App\Core\Shared\Domain\PublicBaseUrl;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class PublicBaseUrlTest extends TestCase
{
    #[DataProvider('valid')]
    public function testTrustedHttpsBasesAreAccepted(string $url): void
    {
        self::assertTrue(PublicBaseUrl::isValid($url));
    }

    /** @return iterable<string, array{string}> */
    public static function valid(): iterable
    {
        yield 'DNS' => ['https://example.org'];

        yield 'DNS with port and path' => ['https://www.example.org:8443/site/'];

        yield 'punycode' => ['https://xn--bcher-kva.example'];

        yield 'localhost' => ['https://localhost'];

        yield 'localhost with port' => ['https://localhost:10210'];

        yield 'IPv4 with port' => ['https://192.0.2.30:20210'];

        yield 'IPv6 loopback' => ['https://[::1]:10210/site/'];

        yield 'IPv6' => ['https://[2001:db8::1]'];

        yield 'encoded path' => ['https://localhost:10210/caf%C3%A9/my%20site'];

        yield 'dots within a segment' => ['https://localhost/site..name/.well-known'];

        yield 'digits unrestricted in configuration' => ['https://localhost/site/123456'];
    }

    #[DataProvider('invalid')]
    public function testUnsafeOrMalformedBasesAreRefused(string $url): void
    {
        self::assertFalse(PublicBaseUrl::isValid($url));
    }

    /** @return iterable<string, array{string}> */
    public static function invalid(): iterable
    {
        yield 'empty' => [''];

        yield 'http' => ['http://localhost:10210'];

        yield 'no scheme' => ['localhost:10210'];

        yield 'no host' => ['https:///site'];

        yield 'userinfo' => ['https://user:secret@localhost:10210'];

        yield 'empty userinfo' => ['https://@example.org'];

        yield 'query' => ['https://localhost:10210?redirect=evil'];

        yield 'empty query' => ['https://example.org?'];

        yield 'fragment' => ['https://192.0.2.30:20210#fragment'];

        yield 'empty fragment' => ['https://example.org#'];

        yield 'invalid DNS' => ['https://exa_mple.org'];

        yield 'unbracketed IPv6' => ['https://::1'];

        yield 'invalid IPv6' => ['https://[bad]'];

        yield 'empty port' => ['https://example.org:'];

        yield 'invalid port' => ['https://localhost:65536'];

        yield 'parent traversal' => ['https://example.org/site/../other'];

        yield 'trailing traversal' => ['https://example.org/site/..'];

        yield 'current directory' => ['https://example.org/./site'];

        yield 'encoded traversal' => ['https://localhost/%2e%2E/site'];

        yield 'encoded separator traversal' => ['https://localhost/site%2f..%2fother'];

        yield 'backslash' => ['https://example.org/site\\other'];

        yield 'encoded backslash' => ['https://example.org/site%5cother'];

        yield 'encoded control' => ['https://example.org/site%0d%0a'];

        yield 'literal control' => ["https://example.org/site\n"];

        yield 'literal space' => ['https://example.org/my site'];

        yield 'invalid percent escape' => ['https://example.org/%zz'];
    }
}
