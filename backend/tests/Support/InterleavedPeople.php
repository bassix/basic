<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Core\Customers\Application\Person\CustomerId;
use App\Core\Customers\Application\Person\People;
use App\Core\Customers\Application\Person\PersonId;
use App\Core\Customers\Application\Person\PersonRecord;
use App\Core\Customers\Domain\Person\Customer;
use App\Core\Customers\Domain\Person\Person;
use App\Core\Shared\Application\AdminListWindow;

/**
 * The real store with another writer in between, at the instants that no lock covers once the locks fail: the look
 * for the holder of an address before an insert, the compare-and-set of a change and the compare of a deletion.
 */
final class InterleavedPeople implements People
{
    /** How many looks for the holder of an address see nobody: the other writer has not committed yet. */
    public int $blind = 0;

    public int $lockFailures = 0;

    /** @var (\Closure(string): void)|null runs with the id before a compare reaches the store, as the writer who came first */
    public ?\Closure $first = null;

    /** @var list<list<string>> the persons and customers of every pass over the session table */
    public array $ended = [];

    public function __construct(private readonly People $store)
    {
    }

    public function retryable(\Throwable $error): bool
    {
        return $error instanceof \RuntimeException && 'simulated contention' === $error->getMessage();
    }

    public function legacyCustomer(string $email): ?array
    {
        return $this->store->legacyCustomer($email);
    }

    public function legacyOwner(string $email): ?string
    {
        return $this->store->legacyOwner($email);
    }

    public function find(CustomerId $id): ?PersonRecord
    {
        return $this->store->find($id);
    }

    public function members(CustomerId $id): array
    {
        return $this->store->members($id);
    }

    public function person(PersonId $id): ?PersonRecord
    {
        return $this->store->person($id);
    }

    public function persons(CustomerId $id): array
    {
        return $this->store->persons($id);
    }

    public function holderOf(string $email): ?array
    {
        if ($this->blind > 0) {
            --$this->blind;

            return null;
        }

        return $this->store->holderOf($email);
    }

    public function add(Customer $customer, ?Person $main): void
    {
        $this->store->add($customer, $main);

        if ($this->lockFailures > 0) {
            --$this->lockFailures;

            throw new \RuntimeException('simulated contention');
        }
    }

    public function replace(Customer $customer, Customer $before, ?Person $person = null): bool
    {
        if ($this->first instanceof \Closure) {
            ($this->first)($before->id);
        }

        return $this->store->replace($customer, $before, $person);
    }

    public function addPerson(Person $person): void
    {
        $this->store->addPerson($person);
    }

    public function addressGiven(Person $person, \DateTimeImmutable $at): void
    {
        $this->store->addressGiven($person, $at);
    }

    public function withdrawShares(CustomerId $id): void
    {
        $this->store->withdrawShares($id);
    }

    public function updatePerson(Person $person): void
    {
        $this->store->updatePerson($person);
    }

    public function erasePerson(PersonId $id): void
    {
        $this->store->erasePerson($id);
    }

    public function holdTrashed(CustomerId $id, int $revision): bool
    {
        if ($this->first instanceof \Closure) {
            ($this->first)($id->value);
        }

        return $this->store->holdTrashed($id, $revision);
    }

    public function erase(CustomerId $id): void
    {
        $this->store->erase($id);
    }

    public function endSessions(array $ids): void
    {
        $this->ended[] = array_map(static fn (CustomerId|PersonId $id): string => $id->value, $ids);
        $this->store->endSessions($ids);
    }

    public function page(AdminListWindow $window, string $search, string $locale, string $kind, string $view, string $sort, string $direction, bool $combined = false, bool $accounts = true): array
    {
        return $this->store->page($window, $search, $locale, $kind, $view, $sort, $direction, $combined, $accounts);
    }

    public function count(): int
    {
        return $this->store->count();
    }

    public function ids(): iterable
    {
        return $this->store->ids();
    }
}
