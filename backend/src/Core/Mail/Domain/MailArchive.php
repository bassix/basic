<?php

declare(strict_types=1);

namespace App\Core\Mail\Domain;

/** Independent Sent filing evidence; never controls the SMTP state machine. */
class MailArchive
{
    public const int MAX_ATTEMPTS = 5;

    /** How long a copy waits for a mail server that does not answer. */
    private const string PATIENCE = '-3 days';
    private int $attempts = 0;
    private int $appendAttempts = 0;
    private int $takeovers = 0;
    private ?\DateTimeImmutable $claimedAt = null;
    private ?string $claimedBy = null;
    private ?int $uidValidity = null;
    private ?int $uid = null;
    private ?string $failureReason;
    private ?\DateTimeImmutable $storedAt = null;

    private function __construct(
        public readonly string $id,
        public readonly string $intentId,
        public readonly ?string $accountId,
        public readonly ?int $accountVersion,
        public readonly ?string $imapFingerprint,
        public readonly string $folder,
        public readonly string $messageId,
        public readonly \DateTimeImmutable $messageDate,
        public readonly \DateTimeImmutable $createdAt,
        private string $status,
        ?string $reason,
    ) {
        $this->failureReason = $reason;
    }

    public static function forAccepted(MailIntent $intent, \DateTimeImmutable $now): self
    {
        $reason = null;
        $status = 'pending';
        $sender = $intent->payload()['sender'] ?? null;
        $mode = \is_array($sender) && \is_string($sender['copyMode'] ?? null) ? $sender['copyMode'] : 'none';
        $folder = \is_array($sender) && \is_string($sender['sentFolder'] ?? null) ? $sender['sentFolder'] : '';
        $verified = \is_array($sender) && true === ($sender['imapVerified'] ?? false);
        $accountId = \is_array($sender) && \is_string($sender['imapAccountId'] ?? null) ? $sender['imapAccountId'] : null;
        $accountVersion = \is_array($sender) && \is_int($sender['imapAccountVersion'] ?? null) ? $sender['imapAccountVersion'] : null;
        $fingerprint = \is_array($sender) && \is_string($sender['imapFingerprint'] ?? null) && 1 === preg_match('/^[a-f0-9]{64}$/D', $sender['imapFingerprint']) ? $sender['imapFingerprint'] : null;

        if (null === $intent->snapshotSha256()) {
            $status = 'skipped';
            $reason = 'excluded_or_unavailable_content';
        } elseif ('none' === $mode) {
            $status = 'skipped';
            $reason = 'copy_disabled';
        } elseif ('provider' === $mode) {
            $status = 'skipped';
            $reason = 'provider_copy_unverified';
        } elseif ('imap' !== $mode) {
            $status = 'failed';
            $reason = 'copy_mode_invalid';
        } elseif (!$verified || null === $accountId || null === $fingerprint || '' === $folder) {
            $status = 'failed';
            $reason = 'imap_identity_unavailable';
        }

        return new self($intent->id, $intent->id, $accountId, $accountVersion, $fingerprint, $folder, $intent->messageId() ?? '', $intent->createdAt, $now, $status, $reason);
    }

    public function claim(string $worker, \DateTimeImmutable $now, int $timeout): bool
    {
        if ('storing' === $this->status) {
            if (!$this->claimedAt instanceof \DateTimeImmutable || $this->claimedAt->getTimestamp() + $timeout > $now->getTimestamp()) {
                return false;
            }

            if ($this->takeovers >= 1) {
                $this->unknown('claim_expired_twice');

                return false;
            }
            ++$this->takeovers;
        } elseif ('pending' !== $this->status) {
            return false;
        }
        $this->status = 'storing';
        $this->claimedAt = $now;
        $this->claimedBy = $worker;
        ++$this->attempts;

        return true;
    }

    public function appending(): bool
    {
        if ('storing' !== $this->status || $this->appendAttempts >= 2) {
            return false;
        }
        ++$this->appendAttempts;

        return true;
    }

    public function stored(int $uidValidity, int $uid, \DateTimeImmutable $now): void
    {
        if ('storing' !== $this->status || $uidValidity < 1 || $uid < 1) {
            throw new \DomainException('Sent copy has no valid UID evidence.');
        }
        $this->status = 'stored';
        $this->uidValidity = $uidValidity;
        $this->uid = $uid;
        $this->storedAt = $now;
        $this->failureReason = null;
        $this->clearClaim();
    }

    public function retryableFailure(string $reason): void
    {
        if ('storing' !== $this->status) {
            throw new \DomainException('Only a claimed archive may fail.');
        }
        $this->status = $this->attempts >= self::MAX_ATTEMPTS ? 'failed' : 'pending';
        $this->failureReason = mb_substr($reason, 0, 100);
        $this->clearClaim();
    }

    /** The mail server was not reached, so this claim was no attempt. An append that was prepared and did not happen counts as little. */
    public function postpone(string $reason, \DateTimeImmutable $now, bool $appendUnused): void
    {
        if ('storing' !== $this->status) {
            throw new \DomainException('Only a claimed archive may wait.');
        }
        $this->status = $this->createdAt < $now->modify(self::PATIENCE) ? 'failed' : 'pending';
        $this->failureReason = mb_substr($reason, 0, 100);
        --$this->attempts;
        $this->appendAttempts -= $appendUnused ? 1 : 0;
        $this->clearClaim();
    }

    public function unknown(string $reason): void
    {
        $this->status = 'unknown';
        $this->failureReason = mb_substr($reason, 0, 100);
        $this->clearClaim();
    }

    public function restart(): void
    {
        if (!\in_array($this->status, ['failed', 'unknown'], true)) {
            throw new \DomainException('Only a failed or uncertain Sent copy can be retried.');
        }
        $this->status = 'pending';
        $this->attempts = 0;
        $this->takeovers = 0;
        $this->failureReason = null;
    }

    public function cancel(): void
    {
        if (!\in_array($this->status, ['stored', 'skipped'], true)) {
            $this->status = 'skipped';
            $this->failureReason = 'source_erased';
            $this->clearClaim();
        }
    }

    public function status(): string
    {
        return $this->status;
    }
    public function attempts(): int
    {
        return $this->attempts;
    }
    public function appendAttempts(): int
    {
        return $this->appendAttempts;
    }
    public function takeovers(): int
    {
        return $this->takeovers;
    }
    public function claimedAt(): ?\DateTimeImmutable
    {
        return $this->claimedAt;
    }
    public function claimedBy(): ?string
    {
        return $this->claimedBy;
    }
    public function uidValidity(): ?int
    {
        return $this->uidValidity;
    }
    public function uid(): ?int
    {
        return $this->uid;
    }
    public function storedAt(): ?\DateTimeImmutable
    {
        return $this->storedAt;
    }
    public function failureReason(): ?string
    {
        return $this->failureReason;
    }

    private function clearClaim(): void
    {
        $this->claimedAt = null;
        $this->claimedBy = null;
    }
}
