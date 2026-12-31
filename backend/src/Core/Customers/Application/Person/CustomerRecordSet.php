<?php

declare(strict_types=1);

namespace App\Core\Customers\Application\Person;

use App\Core\Shared\Application\IsolatedTransaction;
use Symfony\Component\DependencyInjection\Attribute\AutowireLocator;
use Symfony\Contracts\Service\ServiceCollectionInterface;

/** Every provider of `app.customer_records`, inside the caller's lock and transaction. */
final readonly class CustomerRecordSet
{
    /** @param ServiceCollectionInterface<CustomerRecords> $providers */
    public function __construct(#[AutowireLocator('app.customer_records')] private ServiceCollectionInterface $providers)
    {
    }

    /** @return array<string, mixed> the sections of all providers by name */
    public function export(PersonId $person, Viewer $viewer, ?\DateTimeImmutable $since): array
    {
        $records = [];

        foreach ($this->providers as $provider) {
            $records += $provider->export($person, $viewer, $since);
        }

        return $records;
    }

    /** @return array<string, mixed> what may go into the file of one contact person: only from a provider that says so */
    public function facts(PersonId $person, ?\DateTimeImmutable $since): array
    {
        $facts = [];

        foreach ($this->providers as $provider) {
            if ($provider instanceof PersonFacts) {
                $facts += $provider->facts($person, $since);
            }
        }

        return $facts;
    }

    /** @return list<array{place: string, value: string}> what the same providers leave out */
    public function typedByOthers(PersonId $person, ?\DateTimeImmutable $since): array
    {
        $texts = [];

        foreach ($this->providers as $provider) {
            if ($provider instanceof PersonFacts) {
                array_push($texts, ...$provider->typedByOthers($person, $since));
            }
        }

        return $texts;
    }

    /** @return list<string> what the erasure ledger names beside the person */
    public function ledgerIds(PersonId $person): array
    {
        $ids = [];

        foreach ($this->providers as $provider) {
            if ($provider instanceof LedgerIds) {
                array_push($ids, ...$provider->ledgerIds($person));
            }
        }

        return $ids;
    }

    public function erase(PersonId $person): void
    {
        foreach ($this->providers as $provider) {
            $provider->erase($person);
        }
    }

    /**
     * For a content set that takes its own customer away (issue 2868): as `erase()`, without the providers the closure
     * names. What such a provider keeps did not come with the customer, and the set must not take it.
     *
     * @param \Closure(CustomerRecords): bool $kept
     */
    public function eraseExcept(PersonId $person, \Closure $kept): void
    {
        foreach ($this->providers as $provider) {
            if (!$kept($provider)) {
                $provider->erase($person);
            }
        }
    }

    /**
     * For the replay after a restore: each provider stands alone, from its creation on, as in `AccountRecordSet` (#2811).
     *
     * @return array<string, \Throwable> the failures by the name of the provider
     */
    public function eraseEach(PersonId $person, IsolatedTransaction $transaction): array
    {
        $failures = [];

        foreach (array_keys($this->providers->getProvidedServices()) as $name) {
            $failure = $transaction->attempt(function () use ($name, $person): void {
                $this->providers->get($name)->erase($person);
            });

            if ($failure instanceof \Throwable) {
                $failures[$name] = $failure;
            }
        }

        return $failures;
    }
}
