<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

use App\Core\Identity\Domain\Profile;
use App\Core\Identity\Domain\User;

/**
 * One row of the user list (R-32-34): the account without its hash or security version, and for a `pending` account
 * its newest invitation: `open`, `expired`, `revoked` or `invalidated` (the account's version moved on), with the expiry
 * and the delivery state of its mail (null while no mail was asked for).
 */
final readonly class StaffMember
{
    /**
     * @param list<string>                                                                               $profiles
     * @param array{state: string, expiresAt: \DateTimeImmutable, delivery: ?string, hint: ?string}|null $invitation
     */
    public function __construct(
        public string $id,
        public string $email,
        public ?string $displayName,
        public string $status,
        public array $profiles,
        public string $locale,
        public \DateTimeImmutable $createdAt,
        public ?\DateTimeImmutable $lastLoginAt,
        public ?array $invitation,
        public ?string $reactivationStatus = null,
        public ?string $restorationStatus = null,
    ) {
    }

    /** @param array{state: string, expiresAt: \DateTimeImmutable, delivery: ?string, hint: ?string}|null $invitation */
    public static function of(User $user, ?array $invitation): self
    {
        return new self($user->id, $user->email()->value, $user->displayName(), $user->status()->value, array_map(static fn (Profile $profile): string => $profile->value, $user->profiles()), $user->locale(), $user->createdAt, $user->lastLoginAt(), $invitation, $user->reactivationStatus()?->value, $user->restorationStatus()?->value);
    }
}
