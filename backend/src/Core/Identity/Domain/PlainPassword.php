<?php

declare(strict_types=1);

namespace App\Core\Identity\Domain;

/**
 * A password as typed or generated, checked before anything hashes it (R-95-31): 8 to 128 characters, never truncated.
 * The hasher port accepts only this type, so the length rule cannot be skipped. `__toString` is deliberately absent and
 * the value is hidden from var_dump and exception traces.
 */
final readonly class PlainPassword
{
    public const int MIN_LENGTH = 8;

    public const int MAX_LENGTH = 128;

    private function __construct(#[\SensitiveParameter] private string $value)
    {
    }

    /** @return array<string, string> */
    public function __debugInfo(): array
    {
        return ['value' => '[redacted]'];
    }

    public static function fromString(#[\SensitiveParameter] string $value): self
    {
        $length = mb_strlen($value);

        if ($length < self::MIN_LENGTH || $length > self::MAX_LENGTH) {
            throw new InvalidPassword(\sprintf('The password must be %d to %d characters long.', self::MIN_LENGTH, self::MAX_LENGTH));
        }

        return new self($value);
    }

    public function reveal(): string
    {
        return $this->value;
    }
}
