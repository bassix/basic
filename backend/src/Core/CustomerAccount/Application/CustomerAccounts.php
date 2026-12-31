<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Application;

use App\Core\Customers\Application\Person\CustomerId;
use App\Core\Customers\Application\Person\PersonId;

/**
 * The accounts of the customer area in `customer_account`: each belongs to one person, and a customer has as many as its
 * persons have (R-31-114). So an account is found by its own id, by the person or by the person's address, never by the
 * customer alone. No staff account is ever read through this port (R-31-10).
 */
interface CustomerAccounts
{
    /**
     * Reads the store, so two calls can give two answers.
     *
     * @phpstan-impure
     */
    public function find(string $accountId): ?CustomerAccount;

    /** The account of the person who holds this normalized address, or null without a person or without an account. */
    public function credentialsOf(string $email): ?CustomerCredentials;

    /**
     * What a registration may know about this normalized address (R-31-08), in one read for every state: of the person
     * its ids and the address, of the customer its status, kind and whether it has other persons. Null when nobody holds the
     * address; a staff account is never looked at.
     *
     * @phpstan-impure
     */
    public function standingOf(string $email): ?AddressStanding;

    /**
     * Creates the active account of a person who proved the mailbox (R-31-52). Runs inside the caller's transaction,
     * which raised the customer's revision (R-31-05).
     *
     * @return ?string the id of the account; null when the person has one already: the caller ends its transaction then
     */
    public function open(PersonId $person, #[\SensitiveParameter] string $passwordHash, \DateTimeImmutable $at): ?string;

    /**
     * A person with their account, if any, and the state of their customer, for what staff do with the account. Whether
     * the person is one of the customer staff named is the caller's question.
     *
     * @phpstan-impure
     */
    public function holder(PersonId $person): ?AccountHolder;

    /**
     * The same for every person of a customer, the oldest first.
     *
     * @return ?list<AccountHolder> null for an unknown customer, empty for a company without a person
     *
     * @phpstan-impure
     */
    public function holdersOf(CustomerId $customer): ?array;

    /**
     * The same by the id of the account.
     *
     * @phpstan-impure
     */
    public function holderOfAccount(string $accountId): ?AccountHolder;

    /**
     * Raises the revision of a customer outside the trash, compare and set: false when it is not this one any more. Every
     * staff change of an account does it, so two changes on one version cannot both happen.
     */
    public function raiseRevision(CustomerId $customer, int $revision): bool;

    /**
     * Creates the `invited` account of a person: no password, security version 1. Runs inside the caller's
     * transaction, which raised the customer's revision (R-31-05).
     *
     * @return ?string the id of the account; null when the person has one already: the caller ends its transaction then
     */
    public function invite(PersonId $person, \DateTimeImmutable $at): ?string;

    /**
     * The security version of a private customer’s invitation that registration may renew. Check status, kind
     * and sole ownership again before writing the link.
     */
    public function invitedVersion(string $accountId): ?int;

    /** Notes a further invitation of an `invited` account; false when it is not that any more. */
    public function invitedAgain(string $accountId, int $securityVersion, \DateTimeImmutable $at): bool;

    /** The invitation is accepted (R-31-100): password and `active`, once, compare and set on state and security version. */
    public function activate(string $accountId, int $securityVersion, #[\SensitiveParameter] string $passwordHash, \DateTimeImmutable $at): bool;

    /**
     * Shuts accounts of one customer and remembers their state (R-31-57), and raises the revision staff looked at, once.
     * False when the customer or one of the accounts is not as it was read; then nothing was written, also inside the
     * caller's transaction, which can go on or end. Every session of these accounts ends, and of no other.
     *
     * @param non-empty-list<AccountHolder> $holders
     */
    public function deactivate(array $holders): bool;

    /**
     * Gives accounts the state back that their deactivation ended (R-31-58); the revision and false as above.
     *
     * @param non-empty-list<AccountHolder> $holders
     */
    public function reactivate(array $holders): bool;

    /** The same by the id of the account, for a check of the current password. */
    public function credentialsById(string $accountId): ?CustomerCredentials;

    /**
     * Records the sign-in, and is the last compare of it: one statement that succeeds only while the account is active
     * at this security version and its customer is outside the trash. False when it is not; nothing is written then.
     */
    public function signedIn(string $accountId, int $securityVersion, \DateTimeImmutable $at): bool;

    /** The account of a person in any state, also with the customer in the trash; null for a guest. */
    public function ofPerson(PersonId $person): ?AccountFacts;

    /**
     * Removes an active account whose person stays (R-31-127), compare and set on the security version the caller read.
     * Every session ends at its next request, because the account it names is gone. Runs inside the caller's
     * transaction, which raised the customer's revision.
     */
    public function remove(string $accountId, int $securityVersion): bool;

    /**
     * Sets a new password hash and raises the security version, which ends every session of the account. Compare and
     * set on the security version the caller read.
     *
     * @return ?int the security version this very write produced; null when the account changed in the meantime or
     *              is not active, and nothing was written. A caller that keeps a session keeps it for this version
     *              and never reads the account again to learn it.
     */
    public function changePassword(string $accountId, int $securityVersion, #[\SensitiveParameter] string $passwordHash): ?int;

    /**
     * Raises the security version of an active account, compare and set as above: after a confirmed new address, or when
     * staff end its sessions.
     *
     * @return ?int the security version this very write produced, as above
     */
    public function raiseVersion(string $accountId, int $securityVersion): ?int;

    /**
     * Gives the person who holds this normalized address an active account with this password hash, or replaces the
     * password of the active account they have; a replaced password ends the sessions of the account (security
     * version). Another person of the same customer keeps theirs. An account in any other state is left exactly as it is: an invitation is not accepted, a
     * deactivation is not undone here, and a state this version does not know is named as such. Creating the account
     * raises the customer's revision in the same transaction. So do a confirmed registration (`open`) and an invitation
     * (`invite`): staff may change the address only of a person whose account nobody has accepted (R-31-116, R-31-117).
     *
     * The caller holds the lock of the address and of `$customer`. Written is only what was read: the same account of the same
     * person, at the same security version, with this address and of a customer outside the trash. A new account
     * requires the person to be the only one.
     *
     * @return array{'created'|'updated'|'invited'|'deactivated'|'unknown_state', string}|null the outcome and the account id; null when nobody of this customer holds the address, the customer is in the trash, or that changed until the write
     */
    public function grant(string $email, CustomerId $customer, #[\SensitiveParameter] string $passwordHash, \DateTimeImmutable $at): ?array;
}
