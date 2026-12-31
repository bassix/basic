<?php

declare(strict_types=1);

namespace App\Core\Identity\Domain;

use App\Core\Shared\Domain\EmailAddress;

/**
 * An invitation of a `pending` account (R-32-31): only the hash of the link token is stored, it expires 48 h after
 * creation and is bound to the account's security version at that time. It can be accepted once, or revoked; after
 * either, or after the version moved on (new invitation, profile change, deactivation), the link is dead. The same
 * record also holds registration confirmations and active-account e-mail changes, distinguished by a hashed purpose.
 * Only an e-mail-change record carries a target address and the requesting entry (R-95-35b).
 */
class Invitation
{
    private ?\DateTimeImmutable $acceptedAt = null;

    private ?\DateTimeImmutable $revokedAt = null;

    private function __construct(
        public readonly string $id,
        public readonly string $userId,
        public readonly string $purpose,
        public readonly string $tokenHash,
        public readonly \DateTimeImmutable $expiresAt,
        public readonly ?string $createdBy,
        public readonly int $securityVersion,
        public readonly \DateTimeImmutable $createdAt,
        public readonly ?string $newEmail = null,
        public readonly string $entry = 'admin',
    ) {
    }

    /** @param ?string $createdBy the id of the inviting admin, null for the console */
    public static function issue(
        string $id,
        User $user,
        string $tokenHash,
        \DateTimeImmutable $expiresAt,
        ?string $createdBy,
        \DateTimeImmutable $createdAt,
        LinkPurpose $purpose = LinkPurpose::Invite
    ): self {
        if (UserStatus::Pending !== $user->status()) {
            throw new \LogicException('Only a pending account can be invited.');
        }

        return new self($id, $user->id, $purpose->value, $tokenHash, $expiresAt, $createdBy, $user->securityVersion(), $createdAt);
    }

    public function acceptedAt(): ?\DateTimeImmutable
    {
        return $this->acceptedAt;
    }

    /** E-mail changes reuse the single-use link record, bound to the active account and its current version. */
    public static function emailChange(
        string $id,
        User $user,
        ?EmailAddress $email,
        string $tokenHash,
        \DateTimeImmutable $expiresAt,
        \DateTimeImmutable $createdAt,
        string $entry,
    ): self {
        if (UserStatus::Active !== $user->status() || !\in_array($entry, ['admin', 'account'], true)) {
            throw new \LogicException('An address change needs an active account and a known entry.');
        }

        return new self(
            $id,
            $user->id,
            LinkPurpose::EmailChange->value,
            $tokenHash,
            $expiresAt,
            null,
            $user->securityVersion(),
            $createdAt,
            $email?->value,
            $entry,
        );
    }

    public function revokedAt(): ?\DateTimeImmutable
    {
        return $this->revokedAt;
    }

    /** Why the link cannot set a password for this account now, as a short reason for the security log; null when it can. */
    public function refusal(?User $user, \DateTimeImmutable $now, LinkPurpose $purpose = LinkPurpose::Invite): ?string
    {
        return match (true) {
            LinkPurpose::EmailChange === $purpose && null === $this->newEmail                                      => 'reminder',
            $purpose->value !== $this->purpose                                                                     => 'purpose',
            $this->acceptedAt instanceof \DateTimeImmutable                                                        => 'accepted',
            $this->revokedAt instanceof \DateTimeImmutable                                                         => 'revoked',
            $now >= $this->expiresAt                                                                               => 'expired',
            !$user instanceof User || $user->id !== $this->userId                                                  => 'unknown',
            (LinkPurpose::EmailChange === $purpose ? UserStatus::Active : UserStatus::Pending) !== $user->status() => 'status',
            $user->securityVersion() !== $this->securityVersion                                                    => 'version',
            default                                                                                                => null,
        };
    }

    public function accept(User $user, \DateTimeImmutable $now, LinkPurpose $purpose = LinkPurpose::Invite): void
    {
        if (null !== $this->refusal($user, $now, $purpose)) {
            throw new \LogicException('The invitation cannot be accepted.');
        }
        $this->acceptedAt = $now;
    }

    /** Revocation, reissue and deactivation end an open invitation at once (R-32-31 step 8 and 9); a closed one stays as it is. */
    public function revoke(\DateTimeImmutable $now): void
    {
        if (!$this->acceptedAt instanceof \DateTimeImmutable && !$this->revokedAt instanceof \DateTimeImmutable) {
            $this->revokedAt = $now;
        }
    }
}
