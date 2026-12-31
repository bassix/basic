<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Domain;

/**
 * One address on the newsletter (R-30-10). The address is stored lowercase. A subscriber is `pending` until the link of
 * the confirmation mail is used; the token is stored only as a hash and is single use (R-30-13). `mailsSent` counts the
 * confirmation mails so every one has its own record id and an erasure can name them all (R-30-24).
 */
class Subscriber
{
    /** Valid for 7 days (R-30-13). */
    public const int TOKEN_LIFETIME = 604800;

    /** At most one confirmation mail per address per 24 hours (R-30-12). */
    public const int MAIL_COOLDOWN = 86400;

    /** Unconfirmed rows are moved to trash after 14 days (R-30-13). */
    public const int PENDING_RETENTION = 1209600;

    private SubscriberStatus $status = SubscriberStatus::Pending;
    private ?SubscriberStatus $restorationStatus = null;
    private ?\DateTimeImmutable $restoredAt = null;
    private ?string $confirmHash = null;
    private ?\DateTimeImmutable $confirmExpiresAt = null;
    private ?\DateTimeImmutable $confirmMailedAt = null;
    private ?\DateTimeImmutable $confirmedAt = null;
    private ?\DateTimeImmutable $unsubscribedAt = null;
    private int $mailsSent = 0;
    private ?string $name = null;

    public function __construct(
        public readonly string $id,
        public readonly string $email,
        private string $locale,
        private string $textVersion,
        public readonly \DateTimeImmutable $createdAt,
    ) {
    }

    public function status(): SubscriberStatus
    {
        return $this->status;
    }

    public function trash(): void
    {
        if (SubscriberStatus::Trash === $this->status) {
            return;
        }
        $this->restorationStatus = $this->status;
        $this->status = SubscriberStatus::Trash;
        $this->confirmHash = $this->confirmExpiresAt = null;
    }

    public function restore(\DateTimeImmutable $now): void
    {
        if (SubscriberStatus::Trash !== $this->status || !$this->restorationStatus instanceof SubscriberStatus) {
            throw new \LogicException('Only a trashed subscriber can be restored.');
        }
        $this->status = $this->restorationStatus;
        $this->restorationStatus = null;
        $this->restoredAt = $now;
    }

    public function restorationStatus(): ?SubscriberStatus
    {
        return $this->restorationStatus;
    }

    public function restoredAt(): ?\DateTimeImmutable
    {
        return $this->restoredAt;
    }

    public function locale(): string
    {
        return $this->locale;
    }

    public function name(): ?string
    {
        return $this->name;
    }

    public function changeName(?string $name): void
    {
        $this->name = SubscriberName::normalize($name);
    }

    public function textVersion(): string
    {
        return $this->textVersion;
    }

    public function mailsSent(): int
    {
        return $this->mailsSent;
    }

    public function confirmedAt(): ?\DateTimeImmutable
    {
        return $this->confirmedAt;
    }

    public function unsubscribedAt(): ?\DateTimeImmutable
    {
        return $this->unsubscribedAt;
    }

    public function confirmHash(): ?string
    {
        return $this->confirmHash;
    }

    /** A fresh sign-up can leave trash except after bounce/block; its revoked link cannot impose a cooldown. */
    public function wantsConfirmationMail(\DateTimeImmutable $now): bool
    {
        if (SubscriberStatus::Trash === $this->status) {
            return \in_array($this->restorationStatus, [SubscriberStatus::Pending, SubscriberStatus::Confirmed, SubscriberStatus::Unsubscribed], true);
        }

        if (!\in_array($this->status, [SubscriberStatus::Pending, SubscriberStatus::Unsubscribed], true)) {
            return false;
        }

        return !$this->confirmMailedAt instanceof \DateTimeImmutable || $this->confirmMailedAt <= $now->modify('-' . self::MAIL_COOLDOWN . ' seconds');
    }

    /** Starts (or restarts, after an unsubscribe) the double opt-in with a fresh token and the text the visitor saw. */
    public function requestConsent(string $tokenHash, string $locale, string $textVersion, \DateTimeImmutable $now): void
    {
        $this->awaitConfirmation($locale, $textVersion);
        $this->confirmHash = $tokenHash;
        $this->confirmExpiresAt = $now->modify('+' . self::TOKEN_LIFETIME . ' seconds');
        $this->confirmMailedAt = $now;
        ++$this->mailsSent;
    }

    /** Keeps a fresh sign-up waiting for mail capacity, without deleting past confirmation or withdrawal evidence. */
    public function awaitConfirmation(string $locale, string $textVersion): void
    {
        $this->status = SubscriberStatus::Pending;
        $this->restorationStatus = null;
        $this->restoredAt = null;
        $this->locale = $locale;
        $this->textVersion = $textVersion;
        $this->confirmHash = $this->confirmExpiresAt = $this->confirmMailedAt = null;
    }

    /** An import with attested consent (R-30-22): confirmed at the time the person consented, with no mail and no token. */
    public function adoptConsent(\DateTimeImmutable $consentedAt): void
    {
        $this->status = SubscriberStatus::Confirmed;
        $this->confirmedAt = $consentedAt;
        $this->confirmHash = $this->confirmExpiresAt = null;
    }

    /** Confirms once: the token is gone afterwards, so the same link never works twice. */
    public function confirm(\DateTimeImmutable $now): bool
    {
        if (SubscriberStatus::Pending !== $this->status || !$this->confirmExpiresAt instanceof \DateTimeImmutable || $this->confirmExpiresAt <= $now) {
            return false;
        }
        $this->status = SubscriberStatus::Confirmed;
        $this->confirmedAt = $now;
        $this->confirmHash = $this->confirmExpiresAt = null;

        return true;
    }

    /** The operator's manual stop (R-30-20): from any status, never mailed again. Idempotent; true only when this call changed the status. */
    public function block(): bool
    {
        if (SubscriberStatus::Blocked === $this->status) {
            return false;
        }
        $this->status = SubscriberStatus::Blocked;
        $this->confirmHash = $this->confirmExpiresAt = null;

        return true;
    }

    /** The preference centre's language choice (R-30-16). */
    public function changeLocale(string $locale): void
    {
        $this->locale = $locale;
    }

    /** A permanent delivery failure stops campaigns and invalidates any confirmation link. */
    public function bounce(): void
    {
        if (SubscriberStatus::Trash === $this->status) {
            return;
        }

        if (SubscriberStatus::Blocked !== $this->status) {
            $this->status = SubscriberStatus::Bounced;
            $this->confirmHash = $this->confirmExpiresAt = null;
        }
    }

    /** Several registration cycles can be missing. Each later withdrawal replaces the previous time. */
    public function recoverWithdrawal(\DateTimeImmutable $at): void
    {
        if (SubscriberStatus::Unsubscribed === ($this->restorationStatus ?? $this->status)) {
            $this->unsubscribedAt = $at;

            return;
        }

        $this->unsubscribe($at);
    }

    /** Idempotent; bounced and blocked addresses keep their status. True only when this call changed the status. */
    public function unsubscribe(\DateTimeImmutable $now): bool
    {
        if (!\in_array(SubscriberStatus::Trash === $this->status ? $this->restorationStatus : $this->status, [SubscriberStatus::Pending, SubscriberStatus::Confirmed], true)) {
            return false;
        }

        if (SubscriberStatus::Trash === $this->status) {
            $this->restorationStatus = SubscriberStatus::Unsubscribed;
        } else {
            $this->status = SubscriberStatus::Unsubscribed;
        }
        $this->unsubscribedAt = $now;
        $this->confirmHash = $this->confirmExpiresAt = null;

        return true;
    }

    /**
     * The mail record ids of the confirmation mails this subscriber caused, for the erasure of their metadata.
     *
     * @return list<string>
     */
    public function mailRecordIds(): array
    {
        $ids = [];

        for ($number = 1; $number <= $this->mailsSent; ++$number) {
            $ids[] = self::recordId($this->id, $number);
        }

        return $ids;
    }

    /** `n`, the 32 hex digits of the id and the number of the mail in base 36: at most 36 characters, the limit of a record id. */
    public static function recordId(string $id, int $number): string
    {
        return 'n' . str_replace('-', '', $id) . base_convert((string) $number, 10, 36);
    }

    /** @return array{0: string, 1: int}|null the subscriber id and the number of the mail, null for a foreign record id */
    public static function ofRecordId(string $recordId): ?array
    {
        if (1 !== preg_match('/^n([0-9a-f]{8})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{12})([0-9a-z]{1,3})$/D', $recordId, $m)) {
            return null;
        }

        return [$m[1] . '-' . $m[2] . '-' . $m[3] . '-' . $m[4] . '-' . $m[5], (int) base_convert($m[6], 36, 10)];
    }
}
