<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

use App\Core\Identity\Domain\PlainPassword;

/** Argon2id (R-95-31); the input type carries the length check, so nothing longer than 128 characters is ever hashed. */
interface PasswordHasher
{
    public function hash(PlainPassword $password): string;

    /**
     * Without a hash (unknown or `pending` account) the password is checked against a fixed hash of the same cost and
     * the answer is false, so no account has a faster path than another (R-95-15).
     */
    public function verify(?string $hash, PlainPassword $password): bool;
}
