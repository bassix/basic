<?php

declare(strict_types=1);

namespace App\Tests\Unit\Media;

use App\Core\Media\Application\ImageLimits;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class ImageLimitsTest extends TestCase
{
    public function testExactBoundariesAreAccepted(): void
    {
        ImageLimits::check(ImageLimits::BYTES, 8000, 5000);
        ImageLimits::check(1, ImageLimits::EDGE, 1);
        self::assertSame(40_000_000, ImageLimits::PIXELS);
    }

    #[DataProvider('invalidImages')]
    public function testLimitsRejectBeforeDecode(int $bytes, int $width, int $height): void
    {
        $this->expectException(\DomainException::class);
        ImageLimits::check($bytes, $width, $height);
    }

    /** @return iterable<string, array{int, int, int}> */
    public static function invalidImages(): iterable
    {
        yield 'empty' => [0, 1, 1];

        yield 'bytes' => [ImageLimits::BYTES + 1, 1, 1];

        yield 'pixels' => [1, 8000, 5001];

        yield 'width' => [1, ImageLimits::EDGE + 1, 1];

        yield 'height' => [1, 1, ImageLimits::EDGE + 1];

        yield 'zero' => [1, 0, 1];

        yield 'negative' => [1, 1, -1];
    }
}
