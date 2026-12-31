<?php

declare(strict_types=1);

namespace App\Tests\Unit\Shared\Api;

use App\Core\Shared\Presentation\Api\PublicOrigin;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class PublicOriginTest extends TestCase
{
    /** @return iterable<array{string, ?string}> */
    public static function addresses(): iterable
    {
        foreach ([
            '', 'example.test', 'ftp://example.test', 'custom://example.test', 'https:example.test', 'https://',
            'HTTPS://example.test', 'https://Example.test', ' https://a', 'https://a ', 'http://a:80',
            'https://a/', 'https://a//', 'https://a/path', 'https://a?', 'https://a?q', 'https://a#', 'https://a#f',
            'https://a:443', 'https://a:00443', 'https://a:00080', 'https://a:', 'https://a:-1', 'https://a:+1',
            'https://a:xyz', 'https://a:65536', 'https://a:999999999', 'https://u@a', 'https://u:p@a',
            'https://u@@a', 'https://a\\b', 'https://a b', "https://a\rb", "https://a\nb", "https://a\tb", "https://a\x01b",
            'https://999.1.1.1', 'https://256.1.1.1', 'https://example.123', 'https://1.2.3', 'https://1.2.3.4.5',
            'https://2130706433', 'https://192.000.002.010', 'https://0177.0.0.1', 'https://0x7f.0.0.1',
            'https://0x7f000001', 'https://example.0x10', 'https://0X7F000001', 'https://%61', 'https://a%2fb',
            'https://bücher.test', 'https://xn--', 'https://[abcd]', 'https://[127.0.0.1]', 'https://[1:2:3:4:5:6:7:8:]',
            'https://[::ffff:999.1.1.1]', 'https://[fe80::1%25eth0]', 'https://[::1', 'https://[::1]:10210',
        ] as $invalid) {
            yield [$invalid, null];
        }

        // WHATWG serialisation is the application policy. The proxy separately restricts its configuration alphabet.
        foreach ([
            'http://example.test', 'https://example.test', 'https://localhost', 'https://192.168.1.25:10210',
            'https://xn--bcher-kva.test', 'https://a-b', 'https://a:0', 'https://a:1', 'https://a:65535',
            'https://a.', 'https://a_b', 'https://a..b', 'https://-a', 'https://a-', 'https://' . str_repeat('a', 64),
            'https://' . str_repeat('abcd.', 51) . 'test',
        ] as $valid) {
            yield [$valid, $valid];
        }
    }

    #[DataProvider('addresses')]
    public function testOnlyExactBrowserOriginsSurvive(string $configured, ?string $expected): void
    {
        self::assertSame($expected, new PublicOrigin($configured)->value);
    }
}
