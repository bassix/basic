<?php

declare(strict_types=1);

namespace App\Core\Mail\Domain;

/**
 * One mail to one recipient address (R-95-51), created in the transaction of the record that asks for it. The state
 * machine: queued → sending (claim) → accepted | queued (rejected attempt, or postponed during a backup) | failed (third rejection, with reason); a sending intent whose claim expired (crash window) is taken over exactly
 * once, a second expired claim makes it `unknown` for a human to decide; a claimed intent whose record no longer wants
 * the mail is `cancelled` with the record's reason and never sent (R-32-31 step 4); `restart()` (messenger:failed:retry) puts a
 * failed intent back into the queue with a fresh delivery plan; every other transition throws. `budgetedAt` is the one
 * hit on the hourly mail budget (R-95-18), written by the repository's claim together with the first claim and never
 * repeated by retries, takeovers or a technical restart; an operator restart (`restart(true)`) clears it, so the new send is charged again. The payload (the
 * serialized NotificationRequest and the sender snapshot) is dropped on `accepted` and kept for `failed` until the
 * purge (decision of 2026-10-28).
 */
class MailIntent
{
    public const int MAX_ATTEMPTS = 3;
    public readonly ?string $accountOwnerId;

    private MailIntentStatus $status = MailIntentStatus::Queued;
    private int $attempts = 0;
    private int $takeovers = 0;
    private ?\DateTimeImmutable $claimedAt = null;
    private ?string $claimedBy = null;
    private ?\DateTimeImmutable $acceptedAt = null;
    private ?\DateTimeImmutable $budgetedAt = null;
    private ?string $failureReason = null;
    private ?string $snapshotSha256 = null;
    private ?string $snapshotSidecarSha256 = null;
    private ?int $snapshotSize = null;
    private ?string $snapshotPath = null;
    private ?\DateTimeImmutable $contentPrunedAt = null;
    private ?string $messageId = null;
    private ?string $subject = null;
    private readonly ?string $recipientName;

    /** @param array<string, mixed>|null $payload */
    private function __construct(
        public readonly string $id,
        public readonly string $occasion,
        public readonly string $recordId,
        public readonly string $role,
        public readonly string $address,
        private ?array $payload,
        public readonly \DateTimeImmutable $createdAt,
        public readonly ?string $transportAccountId = null,
        public readonly ?int $transportAccountVersion = null,
        public readonly ?string $transportFingerprint = null,
        public readonly ?string $transportRoute = null,
        public readonly ?string $resendOf = null,
        public readonly ?string $inReplyTo = null,
    ) {
        $request = $payload['request'] ?? null;
        $fields = \is_array($request) && \is_array($request['fields'] ?? null) ? $request['fields'] : [];
        $owner = $fields['accountOwnerId'] ?? null;
        $this->accountOwnerId = is_string($owner) ? $owner : null;
        $name = $fields['recipientName'] ?? null;
        $this->recipientName = \is_string($name) && '' !== trim($name) && 1 !== preg_match('/[\\x00-\\x1f\\x7f]/', $name)
            ? mb_substr(trim($name), 0, 200) : null;
    }

    /** An unroutable notification has no message, payload or budget charge. */
    public static function undelivered(string $occasion, string $recordId, string $role, string $address, \DateTimeImmutable $now, string $reason): self
    {
        $intent = new self(MailIntentId::derive($occasion, $recordId, $role, $address), $occasion, $recordId, $role, $address, null, $now);
        $intent->status = MailIntentStatus::Failed;
        $intent->failureReason = $reason;

        return $intent;
    }

    /** @param array<string, mixed> $payload */
    public static function queue(string $occasion, string $recordId, string $role, string $address, array $payload, \DateTimeImmutable $now, ?string $accountId = null, ?int $accountVersion = null, ?string $transportFingerprint = null, ?string $transportRoute = null): self
    {
        return new self(MailIntentId::derive($occasion, $recordId, $role, $address), $occasion, $recordId, $role, $address, $payload, $now, $accountId, $accountVersion, $transportFingerprint, $transportRoute);
    }

    /** @param array<string, mixed> $payload */
    public static function queueWithId(string $id, string $occasion, string $recordId, string $role, string $address, array $payload, \DateTimeImmutable $now, ?string $accountId, ?int $accountVersion, ?string $transportFingerprint = null, ?string $transportRoute = null, ?string $resendOf = null, ?string $inReplyTo = null): self
    {
        if (!MailIntentId::isGiven($id)) {
            throw new \InvalidArgumentException('Mail intent ID must be a UUID version 4 or 7.');
        }

        return new self(strtolower($id), $occasion, $recordId, $role, $address, $payload, $now, $accountId, $accountVersion, $transportFingerprint, $transportRoute, $resendOf, $inReplyTo);
    }

    /**
     * Claims the intent for a worker. Returns false when a second expired claim turned the intent into `unknown`:
     * the caller must not send. A claim that is still valid belongs to another worker and throws.
     *
     * @param int $claimTimeout seconds after which a claim counts as expired (MAIL_CLAIM_TIMEOUT)
     */
    public function claim(string $worker, \DateTimeImmutable $now, int $claimTimeout): bool
    {
        if (MailIntentStatus::Sending === $this->status) {
            if (!$this->claimedAt instanceof \DateTimeImmutable || $this->claimedAt->getTimestamp() + $claimTimeout > $now->getTimestamp()) {
                throw new \DomainException('The mail intent is being sent by another worker.');
            }

            if ($this->takeovers >= 1) {
                $this->status = MailIntentStatus::Unknown;
                $this->failureReason = 'The claim expired twice; whether the mail was sent is unknown.';

                return false;
            }
            ++$this->takeovers;
        } elseif (MailIntentStatus::Queued !== $this->status) {
            throw new \DomainException(\sprintf('A %s mail intent cannot be claimed.', $this->status->value));
        }
        $this->status = MailIntentStatus::Sending;
        $this->claimedAt = $now;
        $this->claimedBy = $worker;

        return true;
    }

    public function isBudgeted(): bool
    {
        return $this->budgetedAt instanceof \DateTimeImmutable;
    }

    /** The transport accepted the message: the payload with the visitor's text is dropped. */
    public function accept(\DateTimeImmutable $now): void
    {
        $this->assertSending('accepted');
        $this->status = MailIntentStatus::Accepted;
        $this->acceptedAt = $now;
        $this->payload = null;
        $this->failureReason = null;
    }

    /** Right before sending, the record refused the mail (R-32-31 step 4): nothing goes out, the payload with its link is dropped. */
    public function cancel(string $reason): void
    {
        $this->assertSending('cancelled');
        $this->status = MailIntentStatus::Cancelled;
        $this->payload = null;
        $this->failureReason = mb_substr($reason, 0, 255);
        $this->claimedAt = null;
        $this->claimedBy = null;
    }

    /** The transport rejected the message: back to the queue, or failed after the third rejection. */
    public function reject(string $reason): void
    {
        $this->assertSending('rejected');
        ++$this->attempts;
        $this->failureReason = mb_substr($reason, 0, 255);
        $this->status = $this->attempts >= self::MAX_ATTEMPTS ? MailIntentStatus::Failed : MailIntentStatus::Queued;
        $this->claimedAt = null;
        $this->claimedBy = null;
    }

    /** Nothing was sent, because the mail storage was held by a backup (#2095): back to the queue, and it does not count as an attempt. */
    public function postpone(): void
    {
        $this->assertSending('postponed');
        $this->status = MailIntentStatus::Queued;
        $this->claimedAt = null;
        $this->claimedBy = null;
    }

    /** A human retries the message from the failure transport (R-95-51): three new attempts, the claim window starts afresh. */
    public function restart(bool $chargeAgain = false): void
    {
        if (MailIntentStatus::Failed !== $this->status) {
            throw new \DomainException(\sprintf('Only a failed mail intent can be restarted, this one is %s.', $this->status->value));
        }
        $this->status = MailIntentStatus::Queued;
        $this->attempts = 0;
        $this->takeovers = 0;
        $this->failureReason = null;

        if ($chargeAgain) {
            $this->budgetedAt = null;
        }
    }

    public function status(): MailIntentStatus
    {
        return $this->status;
    }

    /** @return array<string, mixed>|null */
    public function payload(): ?array
    {
        return $this->payload;
    }

    public function attempts(): int
    {
        return $this->attempts;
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

    public function acceptedAt(): ?\DateTimeImmutable
    {
        return $this->acceptedAt;
    }

    public function budgetedAt(): ?\DateTimeImmutable
    {
        return $this->budgetedAt;
    }

    public function failureReason(): ?string
    {
        return $this->failureReason;
    }

    public function prepare(string $path, string $sha256, string $sidecarSha256, int $size, string $messageId, string $subject): void
    {
        $this->assertSending('prepared');

        if (null !== $this->snapshotSha256) {
            if ($this->snapshotSha256 !== $sha256 || $this->snapshotSidecarSha256 !== $sidecarSha256 || $this->snapshotSize !== $size || $this->snapshotPath !== $path) {
                throw new \DomainException('The prepared mail bytes cannot be changed.');
            }

            return;
        }

        if (1 !== preg_match('/^[a-f0-9]{64}$/', $sha256) || 1 !== preg_match('/^[a-f0-9]{64}$/', $sidecarSha256) || $size < 1 || '' === $messageId) {
            throw new \InvalidArgumentException('Invalid mail snapshot evidence.');
        }

        $this->snapshotPath = $path;
        $this->snapshotSha256 = $sha256;
        $this->snapshotSidecarSha256 = $sidecarSha256;
        $this->snapshotSize = $size;
        $this->messageId = $messageId;
        $this->subject = mb_substr($subject, 0, 200);
    }

    public function snapshotSha256(): ?string
    {
        return $this->snapshotSha256;
    }
    public function snapshotSidecarSha256(): ?string
    {
        return $this->snapshotSidecarSha256;
    }
    public function snapshotSize(): ?int
    {
        return $this->snapshotSize;
    }
    public function snapshotPath(): ?string
    {
        return $this->snapshotPath;
    }
    public function contentPrunedAt(): ?\DateTimeImmutable
    {
        return $this->contentPrunedAt;
    }
    public function messageId(): ?string
    {
        return $this->messageId;
    }

    /** The known name survives payload disposal; it is erased with the retained mail metadata. */
    public function recipientName(): ?string
    {
        return $this->recipientName;
    }

    public function subject(): ?string
    {
        return $this->subject;
    }

    /** Record only the built headers; prepared content and its subject remain immutable, and so does a Message-ID once it is known. */
    public function recordSubject(string $subject, ?string $messageId = null): void
    {
        $this->assertSending('given a subject');

        if (null !== $this->snapshotSha256) {
            throw new \DomainException('The prepared mail subject cannot be changed.');
        }
        $this->subject = mb_substr($subject, 0, 200);
        $this->messageId ??= $messageId;
    }

    /** @param string $reason a fixed code (`snapshot_unavailable`, `mail_tokens_invalid`), never text from a mail or an error */
    public function failEvidence(string $reason = 'snapshot_unavailable'): void
    {
        $this->assertSending('failed');
        $this->status = MailIntentStatus::Failed;
        $this->failureReason = $reason;
        $this->claimedAt = null;
        $this->claimedBy = null;
    }

    private function assertSending(string $transition): void
    {
        if (MailIntentStatus::Sending !== $this->status) {
            throw new \DomainException(\sprintf('Only a sending mail intent can be %s, this one is %s.', $transition, $this->status->value));
        }
    }
}
