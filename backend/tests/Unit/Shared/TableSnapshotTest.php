<?php

declare(strict_types=1);

namespace App\Tests\Unit\Shared;

use App\Tests\Support\TableSnapshot;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class TableSnapshotTest extends TestCase
{
    public function testOnlyRowOrderIsIgnored(): void
    {
        $a = ['value' => '01'];
        $b = ['value' => '1'];
        $before = TableSnapshot::rows([$a, $b, $a]);

        self::assertSame($before, TableSnapshot::rows([$b, $a, $a]));
        self::assertNotSame($before, TableSnapshot::rows([$a, ['value' => 1], $a]));
        self::assertNotSame($before, TableSnapshot::rows([$a, $b]));
        self::assertNotSame($before, TableSnapshot::rows([$a, $b, $a, $b]));
        self::assertNotSame($before, TableSnapshot::rows([$a, $b, $b]));
        self::assertSame([], TableSnapshot::rows([]));
    }

    public function testBinaryColumnsAreComparedByContent(): void
    {
        $stream = fopen('php://memory', 'w+b');
        self::assertIsResource($stream);
        fwrite($stream, "\x00\xff");
        rewind($stream);
        self::assertSame([['data' => "\x00\xff"]], TableSnapshot::rows([['data' => $stream]]));
        fclose($stream);
    }
}
