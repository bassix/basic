<?php

declare(strict_types=1);

namespace App\Tests\Unit\Mail;

use App\Core\Mail\Domain\MessageId;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

/** The Message-ID names the site that sends, and never a name that exists only inside a network (#3057). */
#[Group('critical')]
final class MessageIdTest extends TestCase
{
    private const string ID = '019a0000-0000-7000-8000-000000000057';

    /** Every ending of the list in MessageId, and a name without a dot. */
    private const array INTERNAL = [
        'a.test', 'a.example', 'a.invalid', 'a.localhost', 'mail.example.com', 'example.net', 'example.org', 'a.local', 'a.intranet', 'a.internal',
        'a.private', 'a.corp', 'a.home', 'a.lan', 'a.onion', 'box.home.arpa', 'a.alt', 'a.mail', 'a.localdomain', 'localhost', 'webserver',
    ];

    /** @return iterable<string, array{string, string, string}> */
    public static function sites(): iterable
    {
        yield 'the sender comes first' => ['web@Winter-Bootsbau.DE', 'https://www.example-shop.de', 'winter-bootsbau.de'];

        yield 'a domain in its ASCII form' => ['web@xn--mller-kva.de', '', 'xn--mller-kva.de'];

        foreach (self::INTERNAL as $name) {
            yield 'a sender at ' . $name => ['web@' . $name, 'https://www.winter-bootsbau.de:8443/shop', 'www.winter-bootsbau.de'];

            yield 'a website at ' . $name => ['web@winter-bootsbau.de', 'https://' . $name, 'winter-bootsbau.de'];

            yield 'nothing but ' . $name => ['web@' . $name, 'https://' . $name . ':8443/shop', 'basic.invalid'];
        }

        foreach (['[192.0.2.4]', '[IPv6:2001:db8::1]', '192.0.2.4'] as $name) {
            yield 'a sender at ' . $name => ['web@' . $name, 'https://www.winter-bootsbau.de', 'www.winter-bootsbau.de'];
        }

        foreach (['winter.mailbox', 'my-home.de', 'corp.winter.de', 'example.de', 'winter-example.com', 'winter.arpa', 'winter.a', 'winter.xn--p1ai'] as $name) {
            yield 'public, although it looks odd: ' . $name => ['web@' . $name, '', $name];

            yield 'the same as a website: ' . $name => ['web@localhost', 'https://' . $name, $name];
        }

        yield 'the longest domain that fits' => ['web@' . self::domain(216), 'https://www.winter-bootsbau.de', self::domain(216)];

        yield 'one character more' => ['web@' . self::domain(217), 'https://www.winter-bootsbau.de', 'www.winter-bootsbau.de'];

        yield 'the longest host that fits' => ['web@localhost', 'https://' . self::domain(216), self::domain(216)];

        yield 'a host with one character more' => ['web@localhost', 'https://' . self::domain(217), 'basic.invalid'];

        yield 'a host with an umlaut' => ['web@example.org', 'https://www.müller-bootsbau.de', 'www.xn--mller-bootsbau-gsb.de'];

        foreach (['', 'https://localhost:10210', 'https://192.0.2.4', 'https://[2001:db8::1]', 'https://intranet', 'https://web.local', "https://winter.de\r\nBcc: x", 'no url'] as $url) {
            yield 'no public name at all: ' . json_encode($url) => ['web@example.org', $url, 'basic.invalid'];
        }

        yield 'a line break in the sender' => ["web@winter.de\r\nBcc: x", '', 'basic.invalid'];
    }

    #[DataProvider('sites')]
    public function testItNamesTheSite(string $from, string $publicBaseUrl, string $domain): void
    {
        self::assertSame('<' . self::ID . '@' . $domain . '>', MessageId::of(self::ID, $from, $publicBaseUrl));
        self::assertLessThanOrEqual(255, \strlen(MessageId::of(self::ID, $from, $publicBaseUrl)), 'The column holds 255 characters.');
    }

    public function testTheLongestOneFillsTheColumn(): void
    {
        self::assertSame(255, \strlen(MessageId::of(self::ID, 'web@' . self::domain(216), '')));
    }

    /** A public domain of exactly this many characters. */
    public static function domain(int $length): string
    {
        return str_repeat(str_repeat('a', 49) . '.', 4) . str_repeat('b', $length - 203) . '.de';
    }

    public function testOnlyTheHeaderOfAPreparedMailCounts(): void
    {
        foreach (['basic.invalid', 'winter-bootsbau.de'] as $domain) {
            self::assertSame('<' . self::ID . '@' . $domain . '>', MessageId::inMail("Subject: Hi\r\nMessage-ID: <" . self::ID . '@' . $domain . ">\r\nX: y\r\n\r\nBody", self::ID));
        }

        foreach (["Subject: Hi\r\n\r\nMessage-ID: <" . self::ID . "@winter-bootsbau.de>\r\n", "Message-ID: <019a0000-0000-7000-8000-000000000058@winter-bootsbau.de>\r\n\r\n", ''] as $bytes) {
            self::assertNull(MessageId::inMail($bytes, self::ID));
        }
    }
}
