<?php

declare(strict_types=1);

namespace App\Core\Customers\Application\Person;

/** Read projection only. Never hand a user id to a person command. */
final readonly class LegacyCustomer
{
    public function __construct(public string $id, public string $name, public string $address, public string $locale, public string $status, public int $version, public bool $staff, public \DateTimeImmutable $created, public ?\DateTimeImmutable $login, public string $customerNumber)
    {
    }
}
