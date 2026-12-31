<?php

declare(strict_types=1);

namespace App\Core\Customers\Domain;

final readonly class Address
{
    public const array LIMITS = ['name' => 100, 'company' => 100, 'street' => 100, 'line2' => 100, 'postalCode' => 20, 'city' => 100, 'region' => 100, 'country' => 2, 'phone' => 30];

    /** @param array<string, string> $postal */
    public function __construct(public string $id, public string $owner, public array $postal)
    {
    }

    /** @return array<string, string|bool> */
    public function view(?string $default): array
    {
        return ['id' => $this->id, 'isDefault' => $this->id === $default] + array_intersect_key($this->postal, self::LIMITS);
    }
}
