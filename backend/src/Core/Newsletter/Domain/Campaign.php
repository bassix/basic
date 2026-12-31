<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Domain;

use App\Core\Shared\Domain\ComposedText;

/**
 * One newsletter campaign (R-30-30): a name, one subject, preheader and Markdown body per language, a status and the
 * schedule. The content is the snapshot: it can change only while the campaign is a `draft` (editing a `scheduled` one
 * first returns it to `draft`, R-30-33), so what was confirmed with the recipient count is what is sent. `cursor` is the
 * id of the last subscriber the sending job looked at; subscriber ids sort by time, so the job moves forward only and a
 * crash repeats nothing (R-30-34). `version` is the optimistic lock of the row (Doctrine increments it with every change):
 * an edit that commits while the job starts the campaign, or the other way round, fails instead of overwriting the other.
 */
class Campaign
{
    private CampaignStatus $status = CampaignStatus::Draft;
    private int $version = 1;
    private ?\DateTimeImmutable $scheduledAt = null;
    private int $expectedRecipients = 0;
    private ?\DateTimeImmutable $startedAt = null;
    private ?\DateTimeImmutable $finishedAt = null;
    private string $cursor = '';
    private int $skipped = 0;
    private ?string $pausedReason = null;
    private ?string $testedHash = null;
    private ?\DateTimeImmutable $testedAt = null;
    private ?string $scheduledBy = null;

    /** @var array{lists: list<string>, segment: array{id: string, name: string, criteria: array<string, string>}|null}|null */
    private ?array $target = null;
    private \DateTimeImmutable $updatedAt;

    /** @param array<string, array{subject: string, preheader: string, body: string}> $content */
    public function __construct(
        public readonly string $id,
        private string $name,
        private array $content,
        public readonly string $createdBy,
        public readonly \DateTimeImmutable $createdAt,
    ) {
        $this->name = ComposedText::bounded($name, 120);
        $this->updatedAt = $createdAt;
    }

    public function name(): string
    {
        return $this->name;
    }

    /** @return array<string, array{subject: string, preheader: string, body: string}> */
    public function content(): array
    {
        return $this->content;
    }

    /**
     * Who the campaign goes to: null is every confirmed subscriber of the campaign languages; otherwise the members of any of the
     * lists, narrowed by the copied criteria of a segment (R-30-21, R-30-30).
     *
     * @return array{lists: list<string>, segment: array{id: string, name: string, criteria: array<string, string>}|null}|null
     */
    public function target(): ?array
    {
        return $this->target;
    }

    public function contentHash(): string
    {
        return hash('sha256', json_encode([$this->name, $this->content], \JSON_THROW_ON_ERROR|\JSON_UNESCAPED_UNICODE));
    }

    public function status(): CampaignStatus
    {
        return $this->status;
    }

    public function version(): int
    {
        return $this->version;
    }

    public function scheduledAt(): ?\DateTimeImmutable
    {
        return $this->scheduledAt;
    }

    public function expectedRecipients(): int
    {
        return $this->expectedRecipients;
    }

    public function startedAt(): ?\DateTimeImmutable
    {
        return $this->startedAt;
    }

    public function finishedAt(): ?\DateTimeImmutable
    {
        return $this->finishedAt;
    }

    public function cursor(): string
    {
        return $this->cursor;
    }

    public function skipped(): int
    {
        return $this->skipped;
    }

    public function pausedReason(): ?string
    {
        return $this->pausedReason;
    }

    public function testedAt(): ?\DateTimeImmutable
    {
        return $this->testedAt;
    }

    public function scheduledBy(): ?string
    {
        return $this->scheduledBy;
    }

    public function updatedAt(): \DateTimeImmutable
    {
        return $this->updatedAt;
    }

    /** Whether the current content went out as a test (R-30-32). */
    public function isTested(): bool
    {
        return $this->testedHash === $this->contentHash();
    }

    /**
     * Writes new content. A scheduled campaign goes back to `draft` and loses its schedule (R-30-33); a campaign that is
     * sending, paused, sent or cancelled is read-only. True when the edit unscheduled the campaign.
     *
     * @param array<string, array{subject: string, preheader: string, body: string}>                                          $content
     * @param array{lists: list<string>, segment: array{id: string, name: string, criteria: array<string, string>}|null}|null $target  null leaves the target as it is, an empty list and no segment clears it
     */
    public function edit(string $name, array $content, \DateTimeImmutable $now, ?array $target = null): bool
    {
        if (!\in_array($this->status, [CampaignStatus::Draft, CampaignStatus::Scheduled], true)) {
            throw new \DomainException('campaign_locked');
        }
        $unscheduled = CampaignStatus::Scheduled === $this->status;
        $this->name = ComposedText::bounded($name, 120);
        $this->content = $content;
        $this->target = null === $target ? $this->target : ([] === $target['lists'] && null === $target['segment'] ? null : $target);
        $this->status = CampaignStatus::Draft;
        $this->scheduledAt = null;
        $this->scheduledBy = null;
        $this->expectedRecipients = 0;
        $this->touch($now);

        return $unscheduled;
    }

    public function markTested(\DateTimeImmutable $now): void
    {
        $this->testedHash = $this->contentHash();
        $this->testedAt = $now;
    }

    /** Freezes the campaign for sending; the caller has confirmed `expected`, the count it was shown. */
    public function schedule(\DateTimeImmutable $at, int $expected, string $actor, \DateTimeImmutable $now): void
    {
        $this->assert(CampaignStatus::Draft, 'campaign_not_draft');
        $this->status = CampaignStatus::Scheduled;
        $this->scheduledAt = $at;
        $this->expectedRecipients = $expected;
        $this->scheduledBy = $actor;
        $this->touch($now);
    }

    /** The job of the due campaign; false when it is not (or no longer) scheduled. */
    public function start(\DateTimeImmutable $now): bool
    {
        if (CampaignStatus::Scheduled !== $this->status || !$this->scheduledAt instanceof \DateTimeImmutable || $this->scheduledAt > $now) {
            return false;
        }
        $this->status = CampaignStatus::Sending;
        $this->startedAt = $now;
        $this->touch($now);

        return true;
    }

    /** Idempotent for a paused campaign (the reason of the first pause stays). */
    public function pause(string $reason, \DateTimeImmutable $now): void
    {
        if (CampaignStatus::Paused === $this->status) {
            return;
        }
        $this->assert(CampaignStatus::Sending, 'campaign_not_sending');
        $this->status = CampaignStatus::Paused;
        $this->pausedReason = $reason;
        $this->touch($now);
    }

    public function resume(\DateTimeImmutable $now): void
    {
        if (CampaignStatus::Sending === $this->status) {
            return;
        }
        $this->assert(CampaignStatus::Paused, 'campaign_not_paused');
        $this->status = CampaignStatus::Sending;
        $this->pausedReason = null;
        $this->touch($now);
    }

    public function cancel(\DateTimeImmutable $now): void
    {
        if (CampaignStatus::Cancelled === $this->status) {
            return;
        }

        if (!\in_array($this->status, [CampaignStatus::Scheduled, CampaignStatus::Sending, CampaignStatus::Paused], true)) {
            throw new \DomainException('campaign_not_cancellable');
        }
        $this->status = CampaignStatus::Cancelled;
        $this->finishedAt = $now;
        $this->touch($now);
    }

    public function advance(string $cursor, int $skipped, \DateTimeImmutable $now): void
    {
        $this->assert(CampaignStatus::Sending, 'campaign_not_sending');
        $this->cursor = $cursor;
        $this->skipped += $skipped;
        $this->touch($now);
    }

    /** Every confirmed subscriber was looked at: `sent` means handed to the queue, the counters show what became of the mails. */
    public function finish(\DateTimeImmutable $now): void
    {
        $this->assert(CampaignStatus::Sending, 'campaign_not_sending');
        $this->status = CampaignStatus::Sent;
        $this->finishedAt = $now;
        $this->touch($now);
    }

    /** A copy of the content as a new draft. */
    public function duplicate(string $id, string $name, string $actor, \DateTimeImmutable $now): self
    {
        $copy = new self($id, $name, $this->content, $actor, $now);
        $copy->target = $this->target;

        return $copy;
    }

    private function assert(CampaignStatus $expected, string $code): void
    {
        if ($this->status !== $expected) {
            throw new \DomainException($code);
        }
    }

    private function touch(\DateTimeImmutable $now): void
    {
        $this->updatedAt = $now;
    }
}
