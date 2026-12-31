<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

/** Customer facts extend the shared account projection without exposing the domain entity. */
final readonly class CustomerMember
{
    public function __construct(
        public StaffMember $account,
        public bool $registered,
        public ?\DateTimeImmutable $registeredAt,
        public ?\DateTimeImmutable $confirmedAt,
        public ?\DateTimeImmutable $invitedAt,
        public int $version,
        public bool $registrationExpired,
    ) {
    }
}
