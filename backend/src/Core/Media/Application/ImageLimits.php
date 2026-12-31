<?php

declare(strict_types=1);

namespace App\Core\Media\Application;

final class ImageLimits
{
    public const int BYTES = 20 * 1024 * 1024;
    public const int PIXELS = 40_000_000;
    public const int EDGE = 8192;
    public const int SECONDS = 60;
    public const int RESERVE = 2 * 1024 * 1024 * 1024;

    public static function check(int $bytes, int $width, int $height): void
    {
        if ($bytes < 1 || $bytes > self::BYTES || $width < 1 || $height < 1 || $width > self::EDGE || $height > self::EDGE || $width * $height > self::PIXELS) {
            throw new ImageLimitExceeded('Image limits exceeded.');
        }
    }
}
