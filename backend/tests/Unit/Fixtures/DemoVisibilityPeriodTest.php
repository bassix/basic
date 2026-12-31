<?php

declare(strict_types=1);

namespace App\Tests\Unit\Fixtures;

use App\Core\Blog\Application\VisibilityPeriodInput;
use App\Core\Fixtures\DemoVisibilityPeriod;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class DemoVisibilityPeriodTest extends TestCase
{
    public function testOffsetsBecomeOrdinaryVisibilityInstantsWithoutChangingOtherFields(): void
    {
        $now = new \DateTimeImmutable('2031-03-04T10:00:00Z');
        $resolved = DemoVisibilityPeriod::resolve(['type' => 'text', 'visibleFromDays' => -30, 'visibleUntilDays' => 3650], $now);
        self::assertSame(['type' => 'text', 'visibleFrom' => $now->modify('-30 days')->format(DATE_ATOM), 'visibleUntil' => $now->modify('+3650 days')->format(DATE_ATOM)], $resolved);
        [$from, $until] = VisibilityPeriodInput::read($resolved);
        self::assertEquals($now->modify('-30 days'), $from);
        self::assertEquals($now->modify('+3650 days'), $until);
        self::assertSame(['visibleFromDays' => null, 'visibleUntilDays' => null], DemoVisibilityPeriod::offsets([]));
        self::assertSame([], DemoVisibilityPeriod::resolve([], $now));
        self::assertSame(['visibleFrom' => null, 'visibleUntil' => $now->format(DATE_ATOM)], DemoVisibilityPeriod::resolve(['visibleFromDays' => null, 'visibleUntilDays' => 0], $now));
        $absolute = ['visibleFrom' => '2030-01-01T00:00:00Z', 'visibleUntil' => null];
        self::assertSame($absolute, DemoVisibilityPeriod::resolve($absolute, $now), 'Existing absolute block periods keep their semantics.');
    }

    /** @param array<string, mixed> $input */
    #[DataProvider('invalidOffsets')]
    public function testInvalidOrAmbiguousOffsetsAreRefused(array $input): void
    {
        $this->expectException(\InvalidArgumentException::class);
        DemoVisibilityPeriod::offsets($input);
    }

    /** @return iterable<string, array{array<string, mixed>}> */
    public static function invalidOffsets(): iterable
    {
        yield 'string' => [['visibleFromDays' => '-30']];

        yield 'fraction' => [['visibleUntilDays' => 1.5]];

        yield 'boolean' => [['visibleFromDays' => false]];

        yield 'array' => [['visibleUntilDays' => []]];

        yield 'too early' => [['visibleFromDays' => -36501]];

        yield 'too late' => [['visibleUntilDays' => 36501]];

        yield 'empty window' => [['visibleFromDays' => 1, 'visibleUntilDays' => 1]];

        yield 'reversed window' => [['visibleFromDays' => 2, 'visibleUntilDays' => -2]];

        yield 'ambiguous start' => [['visibleFromDays' => 0, 'visibleFrom' => null]];

        yield 'ambiguous end' => [['visibleUntilDays' => null, 'visibleUntil' => '2031-03-04T10:00:00Z']];
    }
}
