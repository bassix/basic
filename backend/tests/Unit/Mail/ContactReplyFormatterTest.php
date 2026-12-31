<?php

declare(strict_types=1);

namespace App\Tests\Unit\Mail;

use App\Core\Mail\Infrastructure\Mime\ContactReplyFormatter;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class ContactReplyFormatterTest extends TestCase
{
    public function testSeparatesQuotedAndUnquotedLinesAndKeepsQuotedBlankLines(): void
    {
        $formatted = new ContactReplyFormatter()->format("Reply\n> first\n>\n> second\nAfter");

        self::assertSame("Reply\n> first\n>\n> second\nAfter", $formatted['text']);
        self::assertSame([false, true, false], array_column($formatted['html'], 'quoted'));
        self::assertSame(['first', '', 'second'], $formatted['html'][1]['lines']);
    }

    public function testKeepsNestedMarkersAndWrapsOnlyAtWhitespaceWithoutSplittingLongTokens(): void
    {
        $longUrl = 'https://example.invalid/' . str_repeat('x', 100);
        $formatted = new ContactReplyFormatter()->format('>> wrapped words ' . str_repeat('word ', 20) . $longUrl . ' élève');

        self::assertStringStartsWith('>> wrapped words', $formatted['text']);
        self::assertStringContainsString($longUrl, $formatted['text']);
        self::assertStringContainsString('élève', $formatted['text']);

        foreach (explode("\n", $formatted['text']) as $line) {
            if (mb_strlen($line) > 76) {
                self::assertSame('>> ' . $longUrl, $line);
            }
        }
    }

    public function testPreservesQuotedWhitespaceRunsAndCapsVisualNestingWithoutTruncation(): void
    {
        $formatter = new ContactReplyFormatter();
        $spaced = $formatter->format("> first  second\tthird");
        self::assertSame("> first  second\tthird", $spaced['text']);

        $markers = str_repeat('>', 2000);
        $body = '<script>alert(917)</script>';
        $deep = $formatter->format($markers . ' ' . $body);
        self::assertSame($markers . ' ' . $body, $deep['text']);
        self::assertSame(8, $deep['html'][0]['depth']);
        self::assertSame($body, $deep['html'][0]['lines'][0]);
        self::assertSame(str_repeat('>', 1992) . ' ' . $body, $deep['html'][0]['displayLines'][0]);
    }

    public function testDeepQuoteWithManyWordsDoesNotAmplifyThePlainTextOutput(): void
    {
        $message = str_repeat('>', 2000) . ' ' . implode(' ', array_fill(0, 2000, 'word'));
        $formatted = new ContactReplyFormatter()->format($message);

        self::assertSame($message, $formatted['text']);
        self::assertSame(8, $formatted['html'][0]['depth']);
    }

    public function testNoQuoteContentStaysUnchangedAndHtmlRemainsPlainText(): void
    {
        $message = "<script>alert(1)</script>\nNew line";
        $formatted = new ContactReplyFormatter()->format($message);

        self::assertSame($message, $formatted['text']);
        self::assertSame([['quoted' => false, 'lines' => ['<script>alert(1)</script>', 'New line'], 'displayLines' => ['<script>alert(1)</script>', 'New line'], 'depth' => 0, 'quoteDepth' => 0]], $formatted['html']);
    }
}
