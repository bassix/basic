<?php

declare(strict_types=1);

namespace App\Core\Customers\Application;

use App\Core\Customers\Domain\Address;
use App\Core\Customers\Domain\Customer;

interface AddressStore
{
    public function get(string $user): Customer;
    public function find(string $user, string $id): ?Address;
    public function oldestOther(Customer $book): ?Address;
    public function count(string $user): int;

    /** @return list<array<string,string|bool>> */
    public function page(Customer $book, int $offset, int $size): array;
    public function save(Customer $book, string $action, Address $address, \DateTimeImmutable $now): void;
}
