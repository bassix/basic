<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Application;

/** The account of a customer for the data export and the erasure, whatever its state. No hash and no version. */
final readonly class AccountFacts
{
    /** @param 'invited'|'active'|'deactivated'|'unknown' $status `unknown` is a state this version does not know; it is exported and erased like every other */
    public function __construct(
        public string $id,
        public string $status,
        public \DateTimeImmutable $createdAt,
        public ?\DateTimeImmutable $invitedAt,
        public ?\DateTimeImmutable $confirmedAt,
        public ?\DateTimeImmutable $lastLoginAt,
    ) {
    }
}
