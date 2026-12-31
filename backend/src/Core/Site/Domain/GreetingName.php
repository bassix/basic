<?php

declare(strict_types=1);

namespace App\Core\Site\Domain;

use App\Core\Shared\Domain\ComposedText;

final readonly class GreetingName
{
    public string $value;

    public function __construct(string $value)
    {
        $this->value = ComposedText::of($value);

        if ('' === $value || trim($value) !== $value || max(mb_strlen($value), mb_strlen($this->value)) > 12 || 1 === preg_match('/[\p{C}]/u', $value)) {
            throw new \InvalidArgumentException('A greeting name must contain 1 to 12 characters.');
        }
    }
}
