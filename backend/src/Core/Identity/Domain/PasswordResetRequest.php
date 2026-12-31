<?php

declare(strict_types=1);

namespace App\Core\Identity\Domain;

/**
 * A reset link of an `active` account (R-32-11, R-95-34, R-95-35): only the hash of the token is stored, it expires
 * 60 minutes after the request and is bound to the account's security version at that time. It can be redeemed once;
 * afterwards, or after the version moved on (any reset or password change, profile change, deactivation), the link is
 * dead, so one reset ends every other open link of the account.
 */
class PasswordResetRequest
{
    private ?\DateTimeImmutable $usedAt = null;

    private function __construct(
        public readonly string $id,
        public readonly string $userId,
        public readonly string $tokenHash,
        public readonly \DateTimeImmutable $expiresAt,
        public readonly int $securityVersion,
        public readonly \DateTimeImmutable $createdAt,
        public readonly string $entry = 'admin',
    ) {
    }

    public static function issue(
        string $id,
        User $user,
        string $tokenHash,
        \DateTimeImmutable $expiresAt,
        \DateTimeImmutable $createdAt,
        string $entry = 'admin'
    ): self {
        if (UserStatus::Active !== $user->status()) {
            throw new \LogicException('Only an active account can reset its password.');
        }

        return new self($id, $user->id, $tokenHash, $expiresAt, $user->securityVersion(), $createdAt, $entry);
    }

    public function usedAt(): ?\DateTimeImmutable
    {
        return $this->usedAt;
    }

    /** Why the link cannot reset the password of this account now, as a short reason for the security log; null when it can. */
    public function refusal(?User $user, \DateTimeImmutable $now): ?string
    {
        return match (true) {
            $this->usedAt instanceof \DateTimeImmutable           => 'used',
            $now >= $this->expiresAt                              => 'expired',
            !$user instanceof User || $user->id !== $this->userId => 'unknown',
            UserStatus::Active !== $user->status()                => 'status',
            $user->securityVersion() !== $this->securityVersion   => 'version',
            default                                               => null,
        };
    }

    public function redeem(User $user, \DateTimeImmutable $now): void
    {
        if (null !== $this->refusal($user, $now)) {
            throw new \LogicException('The reset link cannot be redeemed.');
        }
        $this->usedAt = $now;
    }
}
