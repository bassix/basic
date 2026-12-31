<?php

declare(strict_types=1);

namespace App\Core\Shared\Domain;

/**
 * A public contact value in its one masked representation (R-95-05a): short chunks, each reversed character by
 * character and Base64-encoded. A hurdle against pattern scrapers, not a secret: a client reconstructs the value.
 */
final readonly class MaskedContact
{
    private const int CHUNK = 4;

    /**
     * @param list<string> $parts
     */
    private function __construct(public string $kind, public array $parts)
    {
    }

    public static function fromValue(string $kind, string $value): self
    {
        if ('' === $kind || '' === $value || !mb_check_encoding($value, 'UTF-8')) {
            throw new \InvalidArgumentException('A masked contact needs a kind and a non-empty UTF-8 value.');
        }

        return new self($kind, array_map(static fn (string $chunk): string => base64_encode(self::reverse($chunk)), mb_str_split($value, self::CHUNK, 'UTF-8')));
    }

    public function reconstruct(): string
    {
        $value = '';

        foreach ($this->parts as $part) {
            $decoded = base64_decode($part, true);
            $value .= false === $decoded ? throw new \InvalidArgumentException('A part is not valid Base64.') : self::reverse($decoded);
        }

        return $value;
    }

    private static function reverse(string $text): string
    {
        return implode('', array_reverse(mb_str_split($text, 1, 'UTF-8')));
    }
}
