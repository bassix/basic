<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Application;

use App\Core\Mail\Application\MailHistory;
use App\Core\Newsletter\Domain\CampaignRecipient;
use App\Core\Newsletter\Domain\CampaignStatus;
use App\Core\Shared\Application\NotificationDeferral;
use App\Core\Shared\Application\NotificationDeliveryGuard;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\Lock\LockFactory;

/**
 * The send-time check of campaign mail (R-30-34): consent and targeting are checked again right before a mail goes out, not only when the
 * campaign was scheduled or the recipient selected. A subscriber who unsubscribed, bounced, was blocked or erased since
 * gets nothing (the intent ends `cancelled`), and so does everyone when the campaign was cancelled or reset to draft.
 * A newly scheduled campaign also refuses stale deliveries from an earlier run. A paused campaign
 * only makes the worker wait (`wait`), so the mail goes out unchanged on resume. The record id of a test mail names no
 * recipient and is never checked.
 */
final readonly class CampaignMailGuard implements NotificationDeliveryGuard, NotificationDeferral
{
    public const int PAUSE_WAIT = 60;

    public function __construct(
        private NewsletterHolds $holds,
        private Campaigns $campaigns,
        private CampaignRecipients $recipients,
        private CampaignAudience $audience,
        private MailHistory $mails,
        #[Autowire(service: 'app.limiter_lock_factory')]
        private LockFactory $locks,
    ) {
    }

    /** Serialize the final audience check and transport handoff with preference changes. */
    public function deliveryLocks(string $occasion, string $recordId): array
    {
        $recipient = $this->recipient($occasion, $recordId);

        return $recipient instanceof CampaignRecipient ? [$this->locks->createLock('newsletter-subscriber-' . $recipient->subscriberId)] : [];
    }

    public function refusal(string $occasion, string $recordId): ?string
    {
        if ('newsletter' === $occasion && str_starts_with($recordId, 't')) {
            $address = $this->mails->addressOf($occasion, $recordId);

            return null !== $address && $this->audience->isTrashedAddress($address) ? 'newsletter_not_subscribed' : null;
        }
        $recipient = $this->recipient($occasion, $recordId);

        if (!$recipient instanceof CampaignRecipient) {
            return null;
        }
        $state = $this->campaigns->deliveryState($recipient->campaignId);

        if (null === $state || !\in_array($state['status'], [CampaignStatus::Sending, CampaignStatus::Paused, CampaignStatus::Sent], true)) {
            return 'newsletter_campaign_cancelled';
        }

        return $this->audience->isConfirmed($recipient->subscriberId, $state['target']) ? null : 'newsletter_not_subscribed';
    }

    public function wait(string $occasion, string $recordId): ?int
    {
        if ('newsletter' === $occasion && $this->holds->recoveryHeld()) {
            return self::PAUSE_WAIT;
        }

        $recipient = $this->recipient($occasion, $recordId);

        return $recipient instanceof CampaignRecipient && CampaignStatus::Paused === $this->campaigns->statusOf($recipient->campaignId) ? self::PAUSE_WAIT : null;
    }

    private function recipient(string $occasion, string $recordId): ?CampaignRecipient
    {
        return 'newsletter' === $occasion && 1 === preg_match('/^c[0-9a-f]{14}r[0-9a-f]{20}$/D', $recordId) ? $this->recipients->byRef($recordId) : null;
    }
}
