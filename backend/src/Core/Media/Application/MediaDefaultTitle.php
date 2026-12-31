<?php

declare(strict_types=1);

namespace App\Core\Media\Application;

/** The same filename fallback as mediaDefaultTitle in the admin. */
final class MediaDefaultTitle
{
    public static function fromFilename(?string $filename): string
    {
        $stem = preg_replace('/\.[^.]*$/u', '', $filename ?? '') ?? '';
        $stem = preg_replace('/[_.-]+/u', ' ', $stem) ?? '';
        $trim = static fn (string $value): string => preg_replace('/^[\s\x{FEFF}]+|[\s\x{FEFF}]+$/u', '', $value) ?? '';

        return $trim(mb_substr($trim($stem), 0, 500));
    }
}
