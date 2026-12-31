<?php

declare(strict_types=1);

namespace App\Tests\Unit\Shared;

use App\Core\Shared\Domain\HttpsUrl;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class HttpsUrlTest extends TestCase
{
    #[DataProvider('valid')]
    public function testAnHttpsUrlWithAHostNameIsAccepted(string $url): void
    {
        self::assertTrue(HttpsUrl::isValid($url));
    }

    /** @return iterable<string, array{string}> */
    public static function valid(): iterable
    {
        yield 'bare host' => ['https://example.org'];

        yield 'subdomain, path, query and fragment' => ['https://www.example.org/about/team?lang=de&x=1#contact'];

        yield 'port' => ['https://example.org:8443/'];

        yield 'punycode host' => ['https://xn--bcher-kva.example/'];

        yield 'percent-encoded path' => ['https://example.org/caf%C3%A9'];

        yield 'percent-encoded space' => ['https://example.org/my%20page'];

        yield 'short digit runs' => ['https://example.org:8443/shop/20/10/page-12345'];

        yield 'exactly 255 characters' => ['https://example.org/' . str_repeat('a', 255 - \strlen('https://example.org/'))];
    }

    #[DataProvider('invalid')]
    public function testEverythingElseIsRefused(string $url): void
    {
        self::assertFalse(HttpsUrl::isValid($url));
    }

    /** @return iterable<string, array{string}> */
    public static function invalid(): iterable
    {
        yield 'empty' => [''];

        yield 'http' => ['http://example.org'];

        yield 'no scheme' => ['example.org'];

        yield 'scheme in capitals' => ['HTTPS://example.org'];

        yield 'javascript' => ['javascript:alert(1)'];

        yield 'data' => ['data:text/html;base64,PHNjcmlwdD4='];

        yield 'protocol relative' => ['//example.org'];

        yield 'user info' => ['https://user:secret@example.org'];

        yield 'looks like an e-mail address' => ['https://example.org/info@example.org'];

        yield 'host without a dot' => ['https://localhost/'];

        yield 'IP literal' => ['https://[::1]/'];

        yield 'empty host' => ['https:///path'];

        yield 'host with underscore' => ['https://exa_mple.org'];

        yield 'unicode host' => ['https://bücher.example'];

        yield 'wa.me link' => ['https://wa.me/492214710142'];

        yield 'six digits' => ['https://example.org/123456'];

        yield 'phone number with separators' => ['https://example.org/call/0221-4710142'];

        yield 'phone number with percent-encoded space' => ['https://example.org/p/555%200142'];

        yield 'phone number in the host' => ['https://555-0142.example.org'];

        yield 'percent-encoded at sign' => ['https://example.org/info%40example.org'];

        yield 'percent-encoded CRLF' => ['https://example.org/%0d%0aSet-Cookie'];

        yield 'percent-encoded backslash' => ['https://example.org/%5c'];

        yield 'space' => ['https://example.org/a b'];

        yield 'trailing newline' => ["https://example.org/\n"];

        yield 'CRLF' => ["https://example.org/\r\nSet-Cookie: x=1"];

        yield 'angle bracket and quote' => ['https://example.org/"><script>'];

        yield 'backslash' => ['https://example.org\\@evil.example'];

        yield 'one character too long' => ['https://example.org/' . str_repeat('a', 256 - \strlen('https://example.org/'))];
    }
}
