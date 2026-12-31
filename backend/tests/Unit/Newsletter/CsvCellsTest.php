<?php

declare(strict_types=1);

namespace App\Tests\Unit\Newsletter;

use App\Core\Newsletter\Application\CsvCells;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class CsvCellsTest extends TestCase
{
    public function testInvalidUtf8IsNeutralisedWhenTheUnicodePatternFails(): void
    {
        // Server databases with UTF-8 text columns reject these bytes before export.
        self::assertSame("\"'=\xff\"\r\n", CsvCells::line(["=\xff"]));
    }

    public function testLeadingControlCharactersDoNotHideAFormula(): void
    {
        // PostgreSQL text cannot store a NUL byte, so this case lives here and not behind the database.
        self::assertSame("\"'\x00=x\"\r\n", CsvCells::line(["\x00=x"]));
    }
}
