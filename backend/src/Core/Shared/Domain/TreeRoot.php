<?php

declare(strict_types=1);

namespace App\Core\Shared\Domain;

/** Display metadata is independent of lazy structural initialization and public consumer bindings. */
class TreeRoot
{
    /** @var array<string, string> */
    public readonly array $labels;

    /** @param array<string, string> $labels */
    public function __construct(public readonly string $id, public readonly string $consumer, public readonly string $purpose, array $labels, public readonly int $sortOrder = 0)
    {
        if (1 !== preg_match('/^[a-z][a-z0-9:._-]{0,63}$/D', $id) || 1 !== preg_match('/^[a-z][a-z0-9._-]{0,31}$/D', $consumer) || !\in_array($purpose, ['taxonomy', 'navigation'], true) || $sortOrder < 0 || $sortOrder > 32767 || [] === $labels || [] !== array_diff(array_keys($labels), ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'])) {
            throw new \InvalidArgumentException('Invalid root descriptor.');
        }

        foreach ($labels as $label) {
            if (!\is_string($label) || !mb_check_encoding($label, 'UTF-8') || '' === trim($label) || mb_strlen($label) > 120 || 1 === preg_match('/[\p{Cc}\p{Cf}]/u', $label)) {
                throw new \InvalidArgumentException('Invalid root label.');
            }
        }
        $this->labels = array_map(static fn (string $label): string => ComposedText::bounded(trim($label), 120), $labels);
    }
}
