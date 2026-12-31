<?php

declare(strict_types=1);

namespace App\Tests\Unit\Newsletter;

use App\Core\Newsletter\Domain\Subscriber;
use App\Core\Newsletter\Domain\SubscriberName;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class SubscriberNameTest extends TestCase
{
    /** @return iterable<string, array{?string, ?string}> */
    public static function names(): iterable
    {
        yield 'null' => [null, null];

        yield 'empty' => ['', null];

        yield 'spaces' => ['   ', null];

        yield 'Unicode spaces' => ["\u{00a0}\u{2003}  ", null];

        yield 'Unicode and punctuation' => ['  Zoë 李 O’Neil-Smith  ', 'Zoë 李 O’Neil-Smith'];

        yield 'literal markup' => [" <b>Ada & 'Bob'</b> ", "<b>Ada & 'Bob'</b>"];

        yield 'literal double quotes' => ['"Ada"', '"Ada"'];

        yield 'literal Twig' => ['{{ x }}', '{{ x }}'];

        yield 'literal Markdown' => ['[x](https://e)', '[x](https://e)'];

        yield 'Persian joiner' => ["علی\u{200c}رضا", "علی\u{200c}رضا"];

        yield 'Indic joiner' => ["क्\u{200d}ष", "क्\u{200d}ष"];

        yield 'digit' => ['١', '١'];

        yield 'NFC before length limit' => [str_repeat("e\u{0301}", 61), str_repeat('é', 61)];

        yield 'Unicode boundary' => [' ' . str_repeat('界', 120) . ' ', str_repeat('界', 120)];
    }

    #[DataProvider('names')]
    public function testNormalizesOptionalLiteralText(?string $input, ?string $expected): void
    {
        self::assertSame($expected, SubscriberName::normalize($input));
    }

    /** @return iterable<string, array{string, string}> */
    public static function invalidNames(): iterable
    {
        yield 'overlong Unicode' => [str_repeat('界', 121), 'Subscriber name must not exceed 120 Unicode characters.'];

        yield 'byte bound before regex' => ['A' . str_repeat(' ', 2_000_000) . 'B', 'Subscriber name must not exceed 1,024 bytes.'];

        yield 'joiner alone' => ["\u{200d}", 'Subscriber name must be valid UTF-8 without controls or line separators.'];

        foreach (["\u{200c}=HYPERLINK(x)", "\u{200d}@SUM(1)", "Ada\u{200d}", "A\u{0378}da"] as $index => $invalid) {
            yield 'unsafe Unicode ' . $index => [$invalid, 'Subscriber name must be valid UTF-8 without controls or line separators.'];
        }

        yield 'punctuation alone' => ['"', 'Subscriber name must contain a letter or digit.'];

        foreach (["\u{202e}", "\u{2066}", "\u{200b}", "\u{feff}", "\u{00ad}", "\u{e000}"] as $index => $invalid) {
            yield 'forbidden character alone ' . $index => [$invalid, 'Subscriber name must be valid UTF-8 without controls or line separators.'];
        }

        foreach (["\r", "\n", "\t", "\0", "\x1f", "\x7f", "\u{0085}", "\u{009f}", "\u{2028}", "\u{2029}", "\u{202e}", "\u{2066}", "\u{200b}", "\u{feff}", "\u{00ad}", "\u{e000}", "\xff", "\xc3\x28"] as $index => $invalid) {
            foreach ([$invalid . 'Ada', 'A' . $invalid . 'da', 'Ada' . $invalid] as $position => $input) {
                yield 'invalid ' . $index . ' position ' . $position => [$input, 'Subscriber name must be valid UTF-8 without controls or line separators.'];
            }
        }
    }

    #[DataProvider('invalidNames')]
    public function testRejectsWithoutEchoingInput(string $input, string $message): void
    {
        try {
            SubscriberName::normalize($input);
            self::fail('Invalid subscriber name was accepted.');
        } catch (\InvalidArgumentException $exception) {
            self::assertSame($message, $exception->getMessage());
        }
    }

    public function testSubscriberDefaultsToNullAndEveryMutationUsesTheRule(): void
    {
        $subscriber = new Subscriber('id', 'name@example.invalid', 'en', 'v', new \DateTimeImmutable());
        self::assertNull($subscriber->name());
        $subscriber->changeName('  Ada  ');

        foreach (["Ada\n", 'A' . str_repeat(' ', 2_000_000) . 'B'] as $invalid) {
            try {
                $subscriber->changeName($invalid);
                self::fail('Invalid mutation was accepted.');
            } catch (\InvalidArgumentException) {
                self::assertSame('Ada', $subscriber->name());
            }
        }
        $subscriber->changeName(null);
        self::assertNull($subscriber->name());
    }
}
