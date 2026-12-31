<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Application;

use App\Core\Customers\Application\Person\PersonId;
use App\Core\Shared\Application\AdminListWindow;

/** The registrations of the customer area in `customer_registration` (plan 31, 4.1). */
interface Registrations
{
    /** @phpstan-impure */
    public function find(string $id): ?Registration;

    /** @phpstan-impure */
    public function byTokenHash(string $hash): ?Registration;

    /** @return list<Registration> every registration of this normalized address in any state, the newest first */
    public function ofAddress(string $email): array;

    /** @return list<Registration> the same for the address this person holds now; those of a colleague are not among them */
    public function ofPerson(PersonId $person): array;

    /**
     * Writes the next state of a registration, or a new one when there is none before. It reads the stored generation
     * first and compares it, so a new and a changed registration cost the same two statements.
     *
     * @throws RegistrationMoved when the registration changed in the meantime, or another pending one holds the address;
     *                           the caller's transaction is lost then
     */
    public function store(Registration $next, ?Registration $before): void;

    /**
     * Removes the row of this generation.
     *
     * @throws RegistrationMoved when it changed in the meantime or is gone
     */
    public function remove(Registration $registration): void;

    public function count(): int;

    /** @return iterable<string> the ids of all registrations in any state */
    public function ids(): iterable;

    /** @return list<string> pending registrations that began at this instant or earlier */
    public function pendingSince(\DateTimeImmutable $instant): array;

    /**
     * @param ''|'pending'|'expired'|'trash' $view      '' is everything outside the trash
     * @param 'created'|'email'              $sort
     * @param 'asc'|'desc'                   $direction
     *
     * @return array{items: list<Registration>, counts: array{all: int, pending: int, expired: int, trash: int}}
     */
    public function page(AdminListWindow $window, string $search, string $view, string $sort, string $direction): array;
}
