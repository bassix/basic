<?php

declare(strict_types=1);

namespace App\Tests\Unit\Shared;

use App\Core\Shared\Domain\ContentContacts;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class ContentContactsHostileInputTest extends TestCase
{
    #[DataProvider('hostileRuns')]
    public function testHostileRunsAreBoundedAndNeverLeakPlainContacts(string $run, string $expectedRun): void
    {
        $email = 'canary-hostile-7f3a@example.invalid';
        $phone = '+49 211 7654321';
        $text = $run . " Reach $email or $phone";
        $start = hrtime(true);
        $masked = ContentContacts::replace($text, static fn (string $kind, string $value): string => '[contact]');
        $error = preg_last_error();
        $omitted = ContentContacts::omit($text);
        $seconds = (hrtime(true) - $start) / 1e9;

        self::assertLessThan(1.0, $seconds, 'Two contact projections must finish within one second, including 256 KiB hostile runs.');

        foreach ([$masked, $omitted] as $output) {
            self::assertStringNotContainsString($email, $output);
            self::assertStringNotContainsString($phone, $output);
        }

        self::assertSame(\PREG_NO_ERROR, $error);
        self::assertSame($expectedRun . ' Reach [contact] or [contact]', $masked);
        self::assertSame(str_replace('[contact]', '', $expectedRun) . ' Reach  or ', $omitted);
    }

    /** @return iterable<string, array{string, string}> */
    public static function hostileRuns(): iterable
    {
        foreach ([4000, 8000, 131072] as $count) {
            yield 'domain-' . $count => ['a@' . str_repeat('a-', $count), '[contact]'];

            $dots = str_repeat('a.', $count);

            yield 'dots-' . $count => [$dots, $dots];

            $symbols = str_repeat("!#$%&'*+/=?^_`{|}~", (int) ceil($count * 2 / 17));

            yield 'symbols-' . $count => [$symbols, $symbols];
        }

        $dots = str_repeat('a.', 20000);

        yield 'reported-jit-stack-exhaustion' => [$dots, $dots];

        yield 'phone-separators' => ['+49' . str_repeat(' (', 8000), '[contact]'];

        yield 'phone-digits' => ['+49 ' . str_repeat('1', 16000), '[contact]'];
    }

    public function testInvalidUtf8FailsClosedInsteadOfLeakingContacts(): void
    {
        $text = "\xFF canary-failure@example.invalid +49 211 7654321";
        self::assertSame('', ContentContacts::replace($text, static fn (string $kind, string $value): string => '[contact]'));
        self::assertSame(\PREG_BAD_UTF8_ERROR, preg_last_error());
        self::assertSame('', ContentContacts::omit($text));
    }

    public function testPcreResourceFailureOmitsTheEntireNode(): void
    {
        $limit = ini_set('pcre.backtrack_limit', '0');
        self::assertIsString($limit);

        try {
            $text = 'Reach canary-failure@example.invalid or +49 211 7654321';
            $masked = ContentContacts::replace($text, static fn (string $kind, string $value): string => '[contact]');
            $error = preg_last_error();
            $omitted = ContentContacts::omit($text);
        } finally {
            ini_set('pcre.backtrack_limit', $limit);
        }

        self::assertSame(\PREG_BACKTRACK_LIMIT_ERROR, $error);
        self::assertSame('', $masked);
        self::assertSame('', $omitted);
    }

    public function testTextNodeSizeBoundaryDoesNotExposeContactsAcrossTheCut(): void
    {
        $contact = 'canary-boundary@example.invalid';
        $prefix = str_repeat(' ', 16384 - \strlen($contact));
        $withinLimit = $prefix . $contact;
        self::assertSame(16384, \strlen($withinLimit));
        self::assertSame($prefix, ContentContacts::omit($withinLimit));
        self::assertSame('x' . $prefix, ContentContacts::omit('x' . $withinLimit));
        self::assertSame(str_repeat('x ', 8190), ContentContacts::omit(str_repeat('x ', 8190) . $contact));
    }

    #[DataProvider('paddedAddresses')]
    public function testPaddedAddressesAreMaskedAsWholeTokens(string $address): void
    {
        foreach ([' ', '<', '>', '"', "'"] as $delimiter) {
            $text = 'Before' . $delimiter . $address . $delimiter . 'After';
            self::assertSame('Before' . $delimiter . '[email]' . $delimiter . 'After', ContentContacts::replace($text, static function (string $kind, string $value) use ($address): string {
                self::assertSame('email', $kind);
                self::assertSame($address, $value);

                return '[email]';
            }));
            self::assertSame('Before' . $delimiter . $delimiter . 'After', ContentContacts::omit($text));
        }
    }

    /** @return iterable<string, array{string}> */
    public static function paddedAddresses(): iterable
    {
        yield 'dotted-local' => [str_repeat('a.', 70) . 'x@y.de'];

        yield 'local-atom' => [str_repeat('a', 70) . '@y.de'];

        yield 'domain-label' => ['x@' . str_repeat('a', 70) . '.de'];
    }

    public function testLongParagraphsKeepAllNonContactText(): void
    {
        $prefix = str_repeat('A legitimate paragraph. ', 1000);
        $suffix = str_repeat(' More ordinary text.', 1000);
        $text = $prefix . $suffix;
        self::assertGreaterThan(40000, \strlen($text));
        self::assertSame($text, ContentContacts::omit($text));
        self::assertSame($text, ContentContacts::replace($text, static fn (string $kind, string $value): string => '[contact]'));

        $email = 'canary-long@example.invalid';
        self::assertSame($text, ContentContacts::omit($prefix . $email . $suffix));
        self::assertSame($prefix . '[contact]' . $suffix, ContentContacts::replace($prefix . $email . $suffix, static fn (string $kind, string $value): string => '[contact]'));
    }

    public function testOversizedTokensKeepProseAndMaskContactBearingTokensWhole(): void
    {
        foreach ([str_repeat('a', 40000) => null, str_repeat('a', 40000) . '@y.de' => 'email', str_repeat('a', 20000) . '123456' . str_repeat('b', 20000) => 'phone'] as $token => $kind) {
            $text = 'Before ' . $token . ' After';
            self::assertSame(null === $kind ? $text : 'Before  After', ContentContacts::omit($text));
            self::assertSame(null === $kind ? $text : 'Before [' . $kind . '] After', ContentContacts::replace($text, static function (string $type, string $value) use ($kind, $token): string {
                self::assertSame($kind, $type);
                self::assertSame($token, $value);

                return '[' . $type . ']';
            }));
        }
    }

    public function testPhoneCrossingAChunkBoundaryIsMaskedWithItsOriginalContext(): void
    {
        $prefix = str_repeat('ordinary ', 1819);
        $phone = '+49 211 7654321';
        $suffix = str_repeat(' more', 4000);
        self::assertSame($prefix . $suffix, ContentContacts::omit($prefix . $phone . $suffix));
        self::assertSame($prefix . 'ID: 0211-123456' . $suffix, ContentContacts::omit($prefix . 'ID: 0211-123456' . $suffix));
    }
}
