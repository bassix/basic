<?php

declare(strict_types=1);

namespace App\Core\Customers\Application\Person;

/**
 * What a content set brings of the customer area (issue 2868): the account of a person with its invitation, and the
 * registrations that wait beside the customers. Published for the customer area, which owns these rows; Customers hands
 * over what the file of the set says and never writes them itself.
 *
 * Nothing of it can be used: an account gets no password, and neither an invitation nor a registration has a link
 * that somebody holds.
 *
 * @phpstan-type Account array{state: 'invited'|'active'|'deactivated', from: 'invited'|'active'|null, at: \DateTimeImmutable, acceptedAt: ?\DateTimeImmutable, lastLoginAt: ?\DateTimeImmutable, invitation: ?string}
 * @phpstan-type SignUp array{id: string, address: string, firstName: ?string, lastName: ?string, locale: string, state: 'pending'|'expired'|'trash', at: \DateTimeImmutable}
 */
interface SetAccounts
{
    /**
     * The account of a person who has none, in the state the file names. `at` is when staff invited the person, or when
     * they registered; `acceptedAt` is set for an invitation that was accepted. `invitation` is the id of the invitation
     * of an account that was never accepted: the record its mail names. The customer is not in the trash yet.
     *
     * @param Account $account
     */
    public function open(PersonId $person, array $account): void;

    /**
     * Whether somebody else registered with the address: a registration that has it and is none of these. That is one of
     * another set, or one a visitor made.
     *
     * @param list<string> $own ids of registrations that are the asking set's
     */
    public function registeredElsewhere(string $email, array $own): bool;

    /**
     * Whether what this provider keeps for a person stays when a set takes its customer away. A registration hangs on
     * the address alone: whoever typed it in may be somebody else, so the set leaves it and takes its own registrations by
     * `unregister()`.
     */
    public function keeps(CustomerRecords $records): bool;

    /**
     * A registration in the state the file names; one with this id that is there already stays as it is.
     *
     * @param SignUp $signUp
     */
    public function register(array $signUp): void;

    /** The registration goes; one that is gone is a finished removal. */
    public function unregister(string $id): void;
}
