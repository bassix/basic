<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Application;

use App\Core\Customers\Application\Person\CustomerRecords;
use App\Core\Customers\Application\Person\LedgerIds;
use App\Core\Customers\Application\Person\PersonFacts;
use App\Core\Customers\Application\Person\PersonId;
use App\Core\Customers\Application\Person\Viewer;
use App\Core\Identity\Application\Area\AreaErasures;
use App\Core\Shared\Application\Clock;

/**
 * The registrations of an address go with the person who holds it (plan 31, R-31-99, R-31-129). Without that a link which
 * was dead because of the customer would work again after their deletion, and open an account for somebody staff erased.
 * The deletion of a customer asks for each person.
 *
 * Each registration has its own id in the erasure ledger, so the replay after a restore finds it without the person
 * (`ManageRegistrations::eraseReplayed`). The lock of the address is held, and everything that changes a registration
 * takes it first.
 */
final readonly class CustomerRegistrationRecords implements CustomerRecords, LedgerIds, PersonFacts
{
    public function __construct(private Registrations $registrations, private AreaErasures $erasures, private Clock $clock)
    {
    }

    /**
     * What somebody typed in to register with the address of the person. The mailbox was never proven, so the name can
     * be anybody's. Staff and the person read the same; whether the clock or staff ended one is not told. One past its
     * days has ended, also before the daily task gets to it.
     */
    public function export(PersonId $person, Viewer $viewer, ?\DateTimeImmutable $since): array
    {
        $now = $this->clock->now();

        return ['registrations' => array_map(static fn (Registration $registration): array => [
            ...$registration->details(),
            'createdAt' => $registration->createdAt->format(\DATE_ATOM),
            'status'    => $registration->isWaiting($now) ? 'pending' : 'ended',
        ], $this->since($person, $since))];
    }

    /** Without the name: whoever typed it did not prove the mailbox, so it can be anybody's. */
    public function facts(PersonId $person, ?\DateTimeImmutable $since): array
    {
        $registrations = [];

        foreach ($this->export($person, Viewer::Staff, $since)['registrations'] as $one) {
            $registrations[] = ['locale' => $one['locale'], 'createdAt' => $one['createdAt'], 'status' => $one['status']];
        }

        return ['registrations' => $registrations];
    }

    public function typedByOthers(PersonId $person, ?\DateTimeImmutable $since): array
    {
        $names = array_map(static fn (Registration $one): string => trim($one->firstName . ' ' . $one->lastName), $this->since($person, $since));

        return array_map(static fn (string $name): array => ['place' => 'registration', 'value' => $name], array_values(array_unique(array_filter($names, static fn (string $name): bool => '' !== $name))));
    }

    public function ledgerIds(PersonId $person): array
    {
        return array_map(static fn (Registration $registration): string => $registration->id, $this->registrations->ofPerson($person));
    }

    public function erase(PersonId $person): void
    {
        foreach ($this->registrations->ofPerson($person) as $registration) {
            $this->registrations->remove($registration);
            $this->erasures->forgetMails($registration->id);
        }
    }

    /** @return list<Registration> begun after that moment; asking again or a restore does not make an older one new */
    private function since(PersonId $person, ?\DateTimeImmutable $since): array
    {
        return array_values(array_filter($this->registrations->ofPerson($person), static fn (Registration $registration): bool => !$since instanceof \DateTimeImmutable || $registration->createdAt > $since));
    }
}
