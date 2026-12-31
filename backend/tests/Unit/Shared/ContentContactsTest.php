<?php

declare(strict_types=1);

namespace App\Tests\Unit\Shared;

use App\Core\Shared\Domain\ContentContacts;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class ContentContactsTest extends TestCase
{
    #[DataProvider('contacts')]
    public function testConservativeDetection(string $text, ?string $kind): void
    {
        $found = [];
        $result = ContentContacts::replace($text, static function (string $type, string $value) use (&$found): string {
            $found[] = [$type, $value];

            return '[contact]';
        });
        self::assertSame(null === $kind ? [] : [[$kind, $text]], $found);
        self::assertSame(null === $kind ? $text : '[contact]', $result);
    }

    /** @return iterable<string, array{string, ?string}> */
    public static function contacts(): iterable
    {
        foreach (['canary-content-7f3a@example.invalid', 'first.last+tag@sub.example.org', 'a@b'] as $text) {
            yield $text => [$text, 'email'];
        }

        foreach (['+49 211 7654321', '+1 (202) 555-0187', '0049 211 7654321', '0211 1234567', '(0211) 123 45 67', '0211/123456', '0151 12345678', '0211.1234567', '+492117654321', '+1234567890123456'] as $text) {
            yield $text => [$text, 'phone'];
        }

        foreach (['2026-11-20', '20.11.2026', '01.02.2026', '01-02-2026', '01/02/2026', '1.234,56 EUR', '0,99', '0123456789', '1234567', '2026', '978-0-123456-47-2', 'ISBN 0-306-40615-2', 'order 0211-123456', 'ID: 0211-123456', '019d2a34-0123-7123-8123-123456789012', 'v0.12.3456', '0.12.3456', '+12 345', 'https://example.org/a@b.invalid?phone=0211/123456', '/files/0211/123456', 'files/0211/123456', 'https://example.org/+49-211-1234567'] as $text) {
            yield $text => [$text, null];
        }
    }

    public function testContactsInSentencesKeepPunctuationAndSurroundingText(): void
    {
        self::assertSame('Write , call .', ContentContacts::omit('Write team@example.invalid, call +49 211 7654321.'));
    }
}
