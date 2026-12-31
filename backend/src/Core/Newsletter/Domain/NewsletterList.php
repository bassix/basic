<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Domain;

use App\Core\Shared\Domain\ComposedText;

/**
 * A named group of subscribers (R-30-21). The `key` is the stable handle of the import column, the export and the API;
 * the name exists per language. A `public` list is offered on the sign-up form and in the preference centre, a private one
 * only the operator can fill. Being a member never makes a person selectable: only `confirmed` subscribers ever receive mail.
 */
class NewsletterList
{
    /** @param array<string, string> $names the display name per language */
    public function __construct(
        public readonly string $id,
        private string $key,
        private array $names,
        private bool $public,
        public readonly \DateTimeImmutable $createdAt,
    ) {
        $this->names = array_map(static fn (string $name): string => ComposedText::bounded($name, 80), $names);
    }

    public function key(): string
    {
        return $this->key;
    }

    /** @return array<string, string> */
    public function names(): array
    {
        return $this->names;
    }

    public function isPublic(): bool
    {
        return $this->public;
    }

    /** The name in the language, else the first stored one, else the key. */
    public function nameIn(string $locale): string
    {
        return $this->names[$locale] ?? (false === ($first = reset($this->names)) ? $this->key : $first);
    }

    /** @param array<string, string> $names */
    public function change(string $key, array $names, bool $public): void
    {
        $this->key = $key;
        $this->names = array_map(static fn (string $name): string => ComposedText::bounded($name, 80), $names);
        $this->public = $public;
    }
}
