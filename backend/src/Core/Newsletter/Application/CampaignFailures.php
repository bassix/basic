<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Application;

use App\Core\Mail\Application\MailDeliveryTally;
use App\Core\Newsletter\Domain\Campaign;
use App\Core\Newsletter\Domain\CampaignRecipient;
use App\Core\Newsletter\Domain\CampaignStatus;
use App\Core\Shared\Application\AntiSpam\AntiSpamSettings;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\QueueBacklog;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\Transaction;
use Psr\Log\LoggerInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\Lock\LockFactory;

/**
 * Retry failed campaign mails (R-30-35, `newsletter.campaigns.send`) oldest first within quota and queue limits.
 * Consent and suppression are checked again; each retry is charged to the hourly quota and is idempotent.
 */
final readonly class CampaignFailures
{
    public const int LIST_MAX = 200;

    public function __construct(
        private NewsletterHolds $holds,
        private Campaigns $campaigns,
        private CampaignRecipients $recipients,
        private MailDeliveryTally $tally,
        private CampaignAudience $audience,
        private NewsletterQuota $quota,
        private QueueBacklog $queue,
        private AntiSpamSettings $settings,
        private Transaction $transaction,
        private Clock $clock,
        #[Autowire(service: 'app.limiter_lock_factory')]
        private LockFactory $locks,
        private LoggerInterface $securityLogger,
    ) {
    }

    /** @return array{restarted: int, skipped: int} */
    public function retry(string $id, string $actor): array
    {
        if ($this->holds->recoveryHeld()) {
            throw new Rejected(Rejection::StateConflict, violations: [['field' => 'status', 'code' => 'newsletter_recovery']]);
        }

        $campaign = $this->campaigns->byId($id) ?? throw new Rejected(Rejection::InvalidRequest);

        if (!\in_array($campaign->status(), [CampaignStatus::Sending, CampaignStatus::Paused, CampaignStatus::Sent], true)) {
            throw new Rejected(Rejection::StateConflict, violations: [['field' => 'status', 'code' => 'campaign_not_retryable']]);
        }
        $result = $this->restart($id);
        $this->securityLogger->info('Newsletter campaign failures retried.', [
            'event'     => 'newsletter_campaign_retry',
            'actor'     => $actor,
            'campaign'  => $id,
            'restarted' => $result['restarted'],
            'skipped'   => $result['skipped'],
        ]);

        return $result;
    }

    /** @return array{restarted: int, skipped: int} */
    private function restart(string $id): array
    {
        $room = min(self::LIST_MAX, $this->room());
        $ids = [];
        $skipped = 0;
        $offset = 0;

        // Collect before restarting: changing statuses while paging would move the remaining failures across offsets.
        while (\count($ids) < $room) {
            $page = $this->tally->failures('newsletter', CampaignRecipient::prefix($id) . 'r', self::LIST_MAX, $offset);
            $offset += \count($page);

            foreach ($page as $failure) {
                $subscriber = $this->recipients->byRef($failure['recordId'])?->subscriberId;

                if (null === $subscriber || 'suppressed' === $failure['reason'] || !$this->audience->isConfirmed($subscriber)) {
                    ++$skipped;

                    continue;
                }
                $ids[] = $failure['recordId'];

                if (\count($ids) >= $room) {
                    break;
                }
            }

            if (\count($page) < self::LIST_MAX) {
                break;
            }
        }

        $restarted = 0;

        foreach ($ids as $ref) {
            $lock = $this->locks->createLock(QueueBacklog::ADMISSION_LOCK, QueueBacklog::ADMISSION_LOCK_TTL);
            $lock->acquire(true);

            try {
                $result = $this->transaction->runWriting(fn (): ?bool => $this->restartOne($id, $ref));
            } finally {
                $lock->release();
            }

            if (null === $result) {
                break;
            }
            $restarted += (int) $result;
            $skipped += (int) !$result;
        }

        return ['restarted' => $restarted, 'skipped' => $skipped];
    }

    private function room(): int
    {
        return min(intdiv($this->settings->queueMax(), 2) - $this->queue->queued(), $this->quota->remaining());
    }

    /** Null stops admission; false skips a recipient that changed since the failure list was read. */
    private function restartOne(string $id, string $ref): ?bool
    {
        if ($this->room() <= 0) {
            return null;
        }
        $campaign = $this->campaigns->byId($id, fresh: true);
        $retryable = $campaign instanceof Campaign
            && \in_array($campaign->status(), [CampaignStatus::Sending, CampaignStatus::Paused, CampaignStatus::Sent], true);
        $failure = array_first($this->tally->failures('newsletter', $ref, 1));
        $subscriber = $this->recipients->byRef($ref)?->subscriberId;
        $eligible = $retryable && null !== $failure && $failure['recordId'] === $ref && 'suppressed' !== $failure['reason']
            && null !== $subscriber && $this->audience->isConfirmed($subscriber);

        if (!$eligible || 0 === $this->tally->restartFailed('newsletter', [$ref])) {
            return false;
        }
        // Charge only the conditional restart that won; a competing retry must not charge the same mail again.
        $this->recipients->recharge([$ref], $this->clock->now());

        return true;
    }
}
