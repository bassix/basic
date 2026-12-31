<?php

declare(strict_types=1);

namespace App\Tests\Support;

final class StreamContents
{
    /** @param resource|string $value */
    public static function read(mixed $value): string
    {
        $contents = \is_resource($value) ? stream_get_contents($value) : $value;

        if (!\is_string($contents)) {
            throw new \RuntimeException('Cannot read stream contents.');
        }

        return $contents;
    }
}
