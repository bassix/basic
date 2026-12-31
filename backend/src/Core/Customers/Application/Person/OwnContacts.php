<?php

declare(strict_types=1);

namespace App\Core\Customers\Application\Person;

use App\Core\Shared\Application\Rejected;

/**
 * The person's side of the contact details (plan 31, 25.6). Published for the customer area, which signs the person in and
 * calls this with the ids of the session; no customer or person id comes from a request. `null` or `false` stands for what
 * does not exist for this person: a foreign or hidden detail, or a customer in the trash.
 *
 * Every write runs `$stillSignedIn` under the customer's lock, as `OwnAddresses` does.
 */
final readonly class OwnContacts
{
    public function __construct(private ManageContacts $contacts)
    {
    }

    /** @return array{items: list<array<string, ?string>>, total: int, max: int, version: int}|null */
    public function list(CustomerId $customer, PersonId $person): ?array
    {
        try {
            return $this->contacts->list($customer, Viewer::Self, $person);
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
     * @throws Rejected 409 `version_conflict`, 422 for the body
     */
    public function add(CustomerId $customer, PersonId $person, string $accountId, array $body, \Closure $stillSignedIn): ?array
    {
        try {
            return $this->contacts->add($customer, Viewer::Self, $accountId, $body, $person, $stillSignedIn);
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
    public function change(CustomerId $customer, PersonId $person, string $contactId, string $accountId, array $body, \Closure $stillSignedIn): ?array
    {
        try {
            return $this->contacts->change($customer, $contactId, Viewer::Self, $accountId, $body, $person, $stillSignedIn);
        } catch (UnknownPerson|UnknownContact) {
            return null;
        }
    }

    /**
     * @param array<array-key, mixed> $body
     * @param \Closure(): void        $stillSignedIn
     *
     * @throws Rejected as for `add`
     */
    public function remove(CustomerId $customer, PersonId $person, string $contactId, string $accountId, array $body, \Closure $stillSignedIn): bool
    {
        try {
            $this->contacts->remove($customer, $contactId, Viewer::Self, $accountId, $body, $person, $stillSignedIn);
        } catch (UnknownPerson|UnknownContact) {
            return false;
        }

        return true;
    }
}
