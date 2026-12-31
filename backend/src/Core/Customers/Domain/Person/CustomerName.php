<?php

declare(strict_types=1);

namespace App\Core\Customers\Domain\Person;

/**
 * The name of a customer (plan 31, R-31-120), one function for the list, the command palette, the related records, the
 * dialogs and the messages: the company name, else the first and last name of the main person, else their address.
 */
final class CustomerName
{
    public static function of(?string $companyName, ?string $firstName, ?string $lastName, ?string $email): string
    {
        $person = trim(trim((string) $firstName) . ' ' . trim((string) $lastName));

        return match (true) {
            null !== $companyName && '' !== trim($companyName) => trim($companyName),
            '' !== $person                                     => $person,
            default                                            => (string) $email,
        };
    }
}
