<?php

declare(strict_types=1);

namespace App\Tests\Support;

/**
 * Decodes the `parts` of a masked contact the way a client does (Base64-decode every part, reverse its characters,
 * join), independent of the encoder in `App\Core\Shared\Domain\MaskedContact`, so a test proves the wire contract and
 * not the class with itself.
 */
final class MaskedParts
{
    /** @param list<string> $parts */
    public static function decode(array $parts): string
    {
        $value = '';

        foreach ($parts as $part) {
            $bytes = base64_decode($part, true);
            $value .= false === $bytes ? throw new \InvalidArgumentException('A part is not valid Base64.') : implode('', array_reverse(mb_str_split($bytes, 1, 'UTF-8')));
        }

        return $value;
    }
}
