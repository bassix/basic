<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Application;

use App\Core\Mail\Application\MailDispatcher;
use App\Core\Mail\Application\MailSendingGate;
use App\Core\Mail\Application\MailSuppressionLookup;
use App\Core\Newsletter\Domain\Campaign;
use App\Core\Newsletter\Domain\CampaignRecipient;
use App\Core\Newsletter\Domain\CampaignStatus;
use App\Core\Shared\Application\AntiSpam\AntiSpamSettings;
use App\Core\Shared\Application\BrandingSnapshot;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\NotificationRequest;
use App\Core\Shared\Application\QueueBacklog;
use App\Core\Shared\Application\Transaction;
use App\Core\Site\Application\OperatorMailFooter;
use App\Core\Site\Application\SiteBrand;
use App\Core\Site\Application\SiteBrandReader;
use Psr\Log\LoggerInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Uid\Uuid;

/**
 * The scheduled job of campaign sending (R-30-34), run every minute. It starts a due campaign and selects the next
 * subscribers for every campaign that is sending: in chunks of at most 200, never more than the share of the hourly rate
 * that belongs to one run and never more than the rate allows in the last hour for all campaigns together (the rate is the
 * configured one, capped at the site mail limit minus a reserve for other mail kinds, and shared with the confirmation mails: NewsletterQuota), and only while the mail queue
 * is below half of its limit (the same room rule as the imported confirmations, so contact and system mail are never
 * starved). A selection writes the record of the subscriber (unique per campaign and subscriber) and the mail intent in one
 * transaction with the new cursor: a crash repeats nothing, a repeated run selects nobody twice. Suppressed addresses are
 * counted, not selected. When the account is paused or missing or the bounce safety stop holds, the campaign is paused with
 * that reason; it never resumes by itself. The worker asks the consent again right before each send (CampaignMailGuard).
 */
final readonly class PlanCampaignSending
{
    public const int CHUNK = 200;

    public function __construct(
        private NewsletterHolds $holds,
        private Campaigns $campaigns,
        private CampaignRecipients $recipients,
        private CampaignAudience $audience,
        private MailSendingGate $gate,
        private MailSuppressionLookup $suppressions,
        private MailDispatcher $mails,
        private QueueBacklog $queue,
        private AntiSpamSettings $settings,
        private NewsletterTokens $tokens,
        private SiteBrandReader $brand,
        private OperatorMailFooter $footer,
        private Transaction $transaction,
        private Clock $clock,
        private LoggerInterface $securityLogger,
        #[Autowire(service: 'app.limiter_lock_factory')]
        private LockFactory $locks,
        private CampaignRate $rate,
        private NewsletterQuota $quota,
    ) {
    }

    /** @return int the number of mails queued */
    public function __invoke(): int
    {
        if ($this->holds->recoveryHeld()) {
            return 0;
        }
        $queued = 0;

        foreach ($this->campaigns->active() as $candidate) {
            $lock = $this->locks->createLock(QueueBacklog::ADMISSION_LOCK, QueueBacklog::ADMISSION_LOCK_TTL);
            $lock->acquire(true);

            try {
                $queued += $this->transaction->runWriting(function () use ($candidate): int {
                    $campaign = $this->campaigns->byId($candidate->id, fresh: true);

                    return $campaign instanceof Campaign ? $this->plan($campaign) : 0;
                });
            } finally {
                $lock->release();
            }
        }

        return $queued;
    }

    private function plan(Campaign $campaign): int
    {
        $now = $this->clock->now();

        if (CampaignStatus::Scheduled === $campaign->status() && $campaign->start($now)) {
            $this->campaigns->save($campaign);
        }

        if (CampaignStatus::Sending !== $campaign->status()) {
            return 0;
        }
        $blocked = $this->gate->blockedReason();

        if (null !== $blocked) {
            $campaign->pause($blocked, $now);
            $this->campaigns->save($campaign);
            $this->securityLogger->warning('Newsletter campaign paused.', ['event' => 'newsletter_campaign_auto_paused', 'campaign' => $campaign->id, 'reason' => $blocked]);

            return 0;
        }
        $rate = $this->rate->perHour();
        $allowance = min(
            self::CHUNK,
            intdiv($this->settings->queueMax(), 2) - $this->queue->queued(),
            (int) ceil($rate / 60),
            $this->quota->remaining(),
        );

        // Without room one row is still looked at: a campaign with nobody left is sent even while its last recipients
        // used up the hour's quota or the queue is full; otherwise it showed "sending" until other mail left room (issue 1795).
        $batch = $this->audience->after($campaign->cursor(), max(1, $allowance), CampaignTarget::fromStored($campaign->target()));

        if ([] === $batch) {
            $campaign->finish($now);
            $this->campaigns->save($campaign);

            return 0;
        }

        if ($allowance <= 0) {
            return 0;
        }
        $brand = ($this->brand)() ?? throw new \LogicException('The site settings row is missing; run the seed.');
        $branding = new BrandingSnapshot($brand->siteName, $brand->defaultLocale, $brand->locales, $brand->themePrimary, $brand->themeSecondary, $brand->themeTertiary, operatorFooter: ($this->footer)($brand->locales));
        $selected = 0;
        $skipped = 0;

        foreach ($batch as $subscriber) {
            if ($this->recipients->exists($campaign->id, $subscriber['id'])) {
                continue;
            }

            if ($this->suppressions->isSuppressed($subscriber['email'])) {
                ++$skipped;

                continue;
            }
            $id = Uuid::v7()->toRfc4122();
            $ref = CampaignRecipient::refOf($campaign->id, $id);
            $this->recipients->add(new CampaignRecipient($id, $campaign->id, $subscriber['id'], $ref, $now));
            $this->mails->dispatch($this->request($campaign, $subscriber, $ref, $brand, $branding));
            ++$selected;
        }
        $campaign->advance(array_last($batch)['id'], $skipped, $now);
        $this->campaigns->save($campaign);

        return $selected;
    }

    /** @param array{id: string, email: string, locale: string, name: ?string} $subscriber */
    private function request(Campaign $campaign, array $subscriber, string $ref, SiteBrand $brand, BrandingSnapshot $branding): NotificationRequest
    {
        // R-30-30: a language without a version falls back to the default language.
        $locale = isset($campaign->content()[$subscriber['locale']]) ? $subscriber['locale'] : $brand->defaultLocale;

        return new NotificationRequest('newsletter', $ref, 'visitor', $subscriber['email'], $locale, $branding, ['name' => $subscriber['name'] ?? '', 'unsubscribeUrl' => $this->tokens->unsubscribeUrl($subscriber['id']), 'preferencesUrl' => $this->tokens->preferencesUrl($subscriber['id'], $subscriber['locale'])]);
    }
}
