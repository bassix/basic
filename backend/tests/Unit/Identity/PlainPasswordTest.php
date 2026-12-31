<?php

declare(strict_types=1);

namespace App\Tests\Unit\Identity;

use App\Core\Identity\Domain\InvalidPassword;
use App\Core\Identity\Domain\PlainPassword;
use App\Core\Identity\Infrastructure\Security\RandomPasswordGenerator;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class PlainPasswordTest extends TestCase
{
    /** @return iterable<string, array{string}> */
    public static function accepted(): iterable
    {
        yield '8 characters' => [str_repeat('a', 8)];

        yield '128 characters' => [str_repeat('a', 128)];

        yield '128 multibyte characters' => [str_repeat('ä', 128)];
    }

    #[DataProvider('accepted')]
    public function testLengthsInsideTheRuleAreKeptUntruncated(string $value): void
    {
        self::assertSame($value, PlainPassword::fromString($value)->reveal());
    }

    /** @return iterable<string, array{string}> */
    public static function rejected(): iterable
    {
        yield 'empty' => [''];

        yield '7 characters' => [str_repeat('a', 7)];

        yield '129 characters' => [str_repeat('a', 129)];
    }

    #[DataProvider('rejected')]
    public function testLengthsOutsideTheRuleAreRejected(string $value): void
    {
        $this->expectException(InvalidPassword::class);

        PlainPassword::fromString($value);
    }

    public function testTheValueIsHiddenFromDumps(): void
    {
        self::assertStringNotContainsString('canary-secret', print_r(PlainPassword::fromString('canary-secret'), true));
    }

    public function testGeneratedPasswordsAreLongRandomAndInsideTheRule(): void
    {
        $generator = new RandomPasswordGenerator();
        $seen = [];

        for ($i = 0; $i < 20; ++$i) {
            $password = $generator->generate()->reveal();
            self::assertMatchesRegularExpression('/^[A-Za-z0-9_-]{24}$/', $password);
            $seen[$password] = true;
        }
        self::assertCount(20, $seen);
    }
}
