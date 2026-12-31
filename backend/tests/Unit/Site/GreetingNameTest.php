<?php

declare(strict_types=1);

namespace App\Tests\Unit\Site;

use App\Core\Site\Domain\GreetingName;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class GreetingNameTest extends TestCase
{
    public function testTwelveUnicodeCharactersAreAccepted(): void
    {
        $value = str_repeat('é', 12);
        self::assertSame($value, new GreetingName($value)->value);
    }

    public function testOneCharacterIsAccepted(): void
    {
        self::assertSame('A', new GreetingName('A')->value);
    }

    #[DataProvider('invalidNames')]
    public function testInvalidNamesAreRejected(string $name): void
    {
        $this->expectException(\InvalidArgumentException::class);
        new GreetingName($name);
    }

    /** @return iterable<string, array{string}> */
    public static function invalidNames(): iterable
    {
        yield 'empty' => [''];

        yield 'whitespace' => ['   '];

        yield 'leading space' => [' Anna'];

        yield 'control character' => ["A\nB"];

        yield 'too long' => [str_repeat('é', 13)];
    }
}
