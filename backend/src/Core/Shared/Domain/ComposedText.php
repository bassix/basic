<?php

declare(strict_types=1);

namespace App\Core\Shared\Domain;

/** Use the same spelling for display text and list searches. Keep case, accents and compatibility characters. */
final class ComposedText
{
    public static function fits(string $value, int $limit): bool
    {
        return mb_strlen($value) <= $limit && mb_check_encoding($value, 'UTF-8') && mb_strlen(self::of($value)) <= $limit;
    }

    /** Also guard direct writes that do not pass through a form validator. */
    public static function bounded(string $value, int $limit): string
    {
        $text = self::of($value);

        if (max(mb_strlen($value), mb_strlen($text)) > $limit) {
            throw new \InvalidArgumentException('Display text exceeds its character limit.');
        }

        return $text;
    }

    public static function of(string $value): string
    {
        $text = \Normalizer::normalize($value, \Normalizer::FORM_C);

        return false === $text ? throw new \InvalidArgumentException('Invalid Unicode text.') : $text;
    }
}
