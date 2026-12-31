<?php

declare(strict_types=1);

namespace App\Core\Customers\Domain;

/** A single pointer per account makes two simultaneous defaults unrepresentable. */
final readonly class Customer
{
    public function __construct(public string $user, public string $version = '', public ?string $default = null)
    {
    }

    public function changed(string $action, string $address, ?string $oldestOther, string $revision): self
    {
        $default = match ($action) {
            'create'  => $this->default ?? $address,
            'default' => $address,
            'remove'  => $address === $this->default ? $oldestOther : $this->default,
            default   => $this->default,
        };

        return new self($this->user, $revision, $default);
    }
}
