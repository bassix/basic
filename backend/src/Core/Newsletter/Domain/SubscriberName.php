<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Domain;

use App\Core\Shared\Domain\ComposedText;

/**
 * Shared by subscriber name writers; punctuation and markup remain literal display text.
 * The value is untrusted plain text, used only as an auto-escaped Twig variable or the name of a Symfony Mime Address,
 * never concatenated into Markdown, Twig source or raw headers (R-95-52/53).
 */
final class SubscriberName
{
    public static function normalize(?string $name): ?string
    {
        if (null === $name) {
            return null;
        }

        if (\strlen($name) > 1024) {
            throw new \InvalidArgumentException('Subscriber name must not exceed 1,024 bytes.');
        }

        // Reject before trimming: whitespace controls must never be silently removed.
        // Joiners U+200C/U+200D are needed in Persian and Indic names; other format characters are forbidden.
        if (1 !== preg_match('//u', $name) || 0 !== preg_match('/[\p{Cc}\p{Cn}\p{Co}\p{Zl}\p{Zp}]|(?![\x{200C}\x{200D}])\p{Cf}|(?<![\p{L}\p{M}])[\x{200C}\x{200D}]|[\x{200C}\x{200D}](?![\p{L}\p{M}])/u', $name)) {
            throw new \InvalidArgumentException('Subscriber name must be valid UTF-8 without controls or line separators.');
        }
        $name = preg_replace('/^\p{Zs}+|\p{Zs}+$/u', '', $name);

        if (null === $name) {
            throw new \InvalidArgumentException('Subscriber name must be valid UTF-8 without controls or line separators.');
        }

        if ('' === $name) {
            return null;
        }

        if (1 !== preg_match('/[\p{L}\p{N}]/u', $name)) {
            throw new \InvalidArgumentException('Subscriber name must contain a letter or digit.');
        }
        $name = ComposedText::of($name);

        if (mb_strlen($name, 'UTF-8') > 120) {
            throw new \InvalidArgumentException('Subscriber name must not exceed 120 Unicode characters.');
        }

        return $name;
    }
}
