<?php

declare(strict_types=1);

namespace App\Core\Customers\Application\Person;

use App\Core\Shared\Application\Rejected;

/**
 * The customer's side of the address book (plan 31, 8.3 and section 10). Published for the customer area, which signs
 * the customer in and calls this with the ids of the session; no customer id comes from a request, and nothing here can
 * look as staff do. The book is the customer's, so every person of a company sees the same one (R-31-131). `null` or `false` stands for what does not exist for this customer: a foreign or hidden address,
 * or a customer in the trash.
 *
 * Every write runs `$stillSignedIn` under the customer's lock, the one staff take to end sessions: it throws when the
 * session ended while the write was on its way, and nothing is written then.
 */
final readonly class OwnAddresses
{
    public function __construct(private CustomerAddresses $addresses)
    {
    }

    /** @return array{items: list<array<string, bool|string|null>>, total: int, max: int, version: int}|null */
    public function list(CustomerId $customer): ?array
    {
        try {
            $book = $this->addresses->list($customer, Viewer::Self);
        } catch (UnknownPerson) {
            return null;
        }
        unset($book['shareMax']);

        return $book;
    }

    /**
     * @param array<array-key, mixed> $body
     * @param \Closure(): void        $stillSignedIn
     *
     * @return array{id: string, version: int}|null
     *
     * @throws Rejected 409 `version_conflict`, 422 for the body
     */
    public function add(CustomerId $customer, string $accountId, array $body, \Closure $stillSignedIn): ?array
    {
        try {
            return $this->addresses->add($customer, Viewer::Self, $accountId, $body, $stillSignedIn);
        } catch (UnknownPerson) {
            return null;
        }
    }

    /**
     * @param array<array-key, mixed> $body
     * @param \Closure(): void        $stillSignedIn
     *
     * @return array{id: string, version: int}|null
     *
     * @throws Rejected as for `add`
     */
    public function change(CustomerId $customer, string $addressId, string $accountId, array $body, \Closure $stillSignedIn): ?array
    {
        try {
            return $this->addresses->change($customer, $addressId, Viewer::Self, $accountId, $body, $stillSignedIn);
        } catch (UnknownPerson|UnknownAddress) {
            return null;
        }
    }

    /**
     * @param array<array-key, mixed> $body
     * @param \Closure(): void        $stillSignedIn
     *
     * @throws Rejected as for `add`
     */
    public function remove(CustomerId $customer, string $addressId, string $accountId, array $body, \Closure $stillSignedIn): bool
    {
        try {
            $this->addresses->remove($customer, $addressId, Viewer::Self, $accountId, $body, $stillSignedIn);
        } catch (UnknownPerson|UnknownAddress) {
            return false;
        }

        return true;
    }

    /**
     * @param array<array-key, mixed> $body
     * @param \Closure(): void        $stillSignedIn
     *
     * @return array{id: string, version: int}|null
     *
     * @throws Rejected as for `add`
     */
    public function chooseDefault(CustomerId $customer, string $addressId, string $accountId, array $body, \Closure $stillSignedIn): ?array
    {
        try {
            return $this->addresses->chooseDefault($customer, $addressId, Viewer::Self, $accountId, $body, $stillSignedIn);
        } catch (UnknownPerson|UnknownAddress) {
            return null;
        }
    }
}
