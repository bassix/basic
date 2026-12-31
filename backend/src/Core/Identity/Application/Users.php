<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

use App\Core\Identity\Domain\User;
use App\Core\Shared\Domain\EmailAddress;

interface Users
{
    /**
     * Flushes at once, so the database's unique constraint on the normalized address decides a race (R-32-31 step 2).
     *
     * @throws EmailAlreadyInUse when an account with the same normalized address exists
     */
    public function add(User $user): void;

    /** Persists an account. Security-version changes and removals go through SaveAccessChange so devices end atomically. */
    public function save(User $user): void;

    /** Removes the account row for good; the caller runs this in its transaction (#592). */
    public function remove(User $user): void;

    public function byEmail(EmailAddress $email): ?User;

    /** Reads the stored row, never an object kept by an earlier request: every session check compares against the database. */
    public function byId(string $id): ?User;

    /** @return list<User> every account, oldest first (the user list, R-32-34) */
    public function all(): array;

    /**
     * The ids of the `active` accounts with `ROLE_ADMIN`, read from the stored rows, never from objects kept earlier: the
     * last-admin check runs under its lock against what other processes committed (R-32-35).
     *
     * @return list<string>
     */
    public function activeAdmins(): array;
}
