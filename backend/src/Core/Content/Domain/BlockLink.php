<?php

declare(strict_types=1);

namespace App\Core\Content\Domain;

use App\Core\Shared\Domain\MediaLink;

/** The link rule of blocks (R-32-61, the rule of R-95-70 for stored data): `/path` or `https://`, or a library document. */
final class BlockLink
{
    public static function valid(string $value): bool
    {
        return \strlen($value) <= 2048
            && (null !== MediaLink::fieldId($value) || 1 === preg_match('~\A/(?![/\\\\])[^\s\\\\\x00-\x1f\x7f]*\z~', $value) || 1 === preg_match('~\Ahttps://[^\s\\\\\x00-\x1f\x7f@]+\z~i', $value));
    }
}
