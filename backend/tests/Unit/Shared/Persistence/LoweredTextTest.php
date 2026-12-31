<?php

declare(strict_types=1);

namespace App\Tests\Unit\Shared\Persistence;

use App\Core\Shared\Infrastructure\Persistence\LoweredText;
use Doctrine\DBAL\Platforms\MariaDBPlatform;
use Doctrine\DBAL\Platforms\PostgreSQLPlatform;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

/** PaletteLettersTest proves on the engines that the letters are found. */
#[Group('critical')]
final class LoweredTextTest extends TestCase
{
    public function testLettersOfTheNeedleAreBoundAndNeverPartOfTheStatement(): void
    {
        $text = LoweredText::matching("ⱥß'ü ⱥ", new MariaDBPlatform());
        self::assertSame('LOWER(REPLACE(REPLACE(c.name, ?, ?), ?, ?))', $text->sql('c.name'));
        self::assertSame(['ẞ', 'ß', 'Ⱥ', 'ⱥ'], $text->operands);
        self::assertSame(['ẞ', 'ß'], LoweredText::matching('ⱥß', new PostgreSQLPlatform())->operands);
    }

    public function testAnOrdinarySearchPaysNothingAndTheNumberOfPairsIsBounded(): void
    {
        $ordinary = LoweredText::matching("müller o'neill", new MariaDBPlatform());
        self::assertSame(['LOWER(c.name)', []], [$ordinary->sql('c.name'), $ordinary->operands]);
        // The Glagolitic alphabet: 48 letters with late pairs.
        $many = LoweredText::matching(implode('', array_map(mb_chr(...), range(0x2C30, 0x2C5F))), new MariaDBPlatform());
        self::assertCount(2 * LoweredText::MAX_PAIRS, $many->operands);
        self::assertSame(2 * LoweredText::MAX_PAIRS, substr_count($many->sql('c.name'), '?'));
    }
}
