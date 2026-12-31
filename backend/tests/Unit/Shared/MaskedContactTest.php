<?php

declare(strict_types=1);

namespace App\Tests\Unit\Shared;

use App\Core\Shared\Domain\MaskedContact;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class MaskedContactTest extends TestCase
{
    #[DataProvider('values')]
    public function testReconstructionRestoresTheValue(string $value): void
    {
        $masked = MaskedContact::fromValue('email', $value);

        self::assertSame($value, $masked->reconstruct());
        self::assertSame('email', $masked->kind);
        self::assertNotContains($value, $masked->parts);
    }

    /** @return iterable<string, array{string}> */
    public static function values(): iterable
    {
        yield 'ascii' => ['info@example.invalid'];

        yield 'phone with plus' => ['+49 221 4710142'];

        yield 'multibyte' => ['jürgen.müller@bücher.invalid'];

        yield 'emoji and cjk' => ['日本語😀テスト'];

        yield 'long address' => [str_repeat('very-long-local-part.', 12) . '@example.invalid'];

        yield 'shorter than a chunk' => ['a'];

        yield 'exactly one chunk' => ['abcd'];
    }

    public function testPartsAreShortReversedBase64Chunks(): void
    {
        $masked = MaskedContact::fromValue('phone', '+49 221 1');

        self::assertSame([base64_encode(' 94+'), base64_encode(' 122'), base64_encode('1')], $masked->parts);
    }

    public function testNoPartContainsTheValueInPlainReversedOrEncodedForm(): void
    {
        $value = 'canary-public-email@public.invalid';
        $masked = MaskedContact::fromValue('email', $value);
        $joined = implode('', $masked->parts);

        foreach ([$value, strrev($value), base64_encode($value), base64_encode(strrev($value))] as $variant) {
            self::assertStringNotContainsString($variant, $joined);
        }

        foreach ($masked->parts as $part) {
            self::assertLessThanOrEqual(8, \strlen($part));
            self::assertDoesNotMatchRegularExpression('/@/', $part);
        }
    }

    /**
     * The operator canary scans (R-95-05a) treat a digit run of six or more as a phone number. With chunks of four
     * characters every part holds at most six Base64 characters of payload, and the first and fifth of them can never be
     * a digit for ASCII input (the high bit group of an ASCII byte is below 32), so no part of a phone number or an
     * address comes close; checked here exhaustively for the characters of a phone number.
     */
    public function testNoPartOfAnAsciiPhoneNumberCarriesADigitRunOfSix(): void
    {
        $alphabet = str_split('0123456789 +-()/.');
        $longest = 0;

        foreach ($alphabet as $a) {
            foreach ($alphabet as $b) {
                foreach ($alphabet as $c) {
                    foreach ($alphabet as $d) {
                        foreach (MaskedContact::fromValue('phone', $a . $b . $c . $d)->parts as $part) {
                            preg_match_all('/\d+/', $part, $runs);
                            $longest = max($longest, ...array_map(\strlen(...), [...$runs[0], '']));
                        }
                    }
                }
            }
        }

        self::assertLessThan(6, $longest);
    }

    #[DataProvider('invalid')]
    public function testInvalidInputIsRejected(string $kind, string $value): void
    {
        $this->expectException(\InvalidArgumentException::class);
        MaskedContact::fromValue($kind, $value);
    }

    /** @return iterable<string, array{string, string}> */
    public static function invalid(): iterable
    {
        yield 'empty value' => ['email', ''];

        yield 'empty kind' => ['', 'a@b.invalid'];

        yield 'invalid UTF-8' => ['email', "abc\xFF"];
    }
}
