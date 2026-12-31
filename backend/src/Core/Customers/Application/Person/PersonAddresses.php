<?php

declare(strict_types=1);

namespace App\Core\Customers\Application\Person;

use App\Core\Customers\Domain\Person\PersonAddress;
use App\Core\Customers\Domain\Person\PersonBook;

/** The rows of the address books (plan 31, 4.1): `customer_address` and the two pointers of `customer`. */
interface PersonAddresses
{
    public function book(CustomerId $customer): PersonBook;

    public function add(PersonAddress $address): void;

    public function update(PersonAddress $address): void;

    public function remove(CustomerId $customer, string $id): void;

    public function point(CustomerId $customer, ?string $billing, ?string $shipping): void;
}
