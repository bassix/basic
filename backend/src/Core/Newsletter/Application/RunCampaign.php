<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Application;

use App\Core\Mail\Application\MailSendingGate;
use App\Core\Newsletter\Domain\Campaign;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\Transaction;
use App\Core\Site\Application\SiteBrandReader;
use Psr\Log\LoggerInterface;

/**
 * What only an administrator may do with a campaign (R-30-33, `newsletter.campaigns.send`): see how many people it reaches,
 * schedule it with the confirmed count, pause, resume and cancel. Every call is logged with the actor's id and the campaign id.
 */
final readonly class RunCampaign
{
    /** A start time this far in the past still counts as "now" (the form was open for a while). */
    private const int PAST_TOLERANCE = 300;

    public function __construct(
        private NewsletterHolds $holds,
        private Campaigns $campaigns,
        private CampaignAudience $audience,
        private MailSendingGate $gate,
        private Transaction $transaction,
        private SiteBrandReader $brand,
        private Clock $clock,
        private LoggerInterface $securityLogger,
        private CampaignRate $rate,
        private bool $requireTest,
        private CampaignImages $images,
    ) {
    }

    /** @return array{recipients: int, fallback: int, perHour: int, estimatedMinutes: int, languages: array<string, int>} */
    public function audience(string $id): array
    {
        $campaign = $this->campaigns->byId($id) ?? throw new Rejected(Rejection::InvalidRequest);
        $target = CampaignTarget::fromStored($campaign->target());
        $perLocale = $this->audience->perLocale($target);
        $total = array_sum($perLocale);
        $default = $this->defaultLocale();
        $fallback = 0;

        foreach ($perLocale as $locale => $count) {
            if (!isset($campaign->content()[$locale]) && $locale !== $default) {
                $fallback += $count;
            }
        }

        return ['recipients' => $total, 'fallback' => $fallback, 'perHour' => $this->rate->perHour(), 'estimatedMinutes' => (int) ceil($total * 60 / max(1, $this->rate->perHour())), 'languages' => $perLocale];
    }

    /** @param int $expected the count the administrator confirmed ("Send to N subscribers") */
    public function schedule(string $id, \DateTimeImmutable $at, int $expected, string $actor): void
    {
        if ($this->holds->recoveryHeld()) {
            throw new Rejected(Rejection::StateConflict, violations: [['field' => 'status', 'code' => 'newsletter_recovery']]);
        }

        $this->change($id, function (Campaign $campaign) use ($at, $expected, $actor): void {
            $now = $this->clock->now();
            CampaignContent::assertSendable($campaign->content(), $this->defaultLocale());
            // Checked again at sending (R-35-30d): a document can be withdrawn after the text was saved, and a mail
            // cannot be corrected.
            $this->images->assertPublic($campaign->content());

            if ($this->requireTest && !$campaign->isTested()) {
                throw new Rejected(Rejection::StateConflict, violations: [['field' => 'status', 'code' => 'test_required']]);
            }

            if ($at < $now->modify('-' . self::PAST_TOLERANCE . ' seconds')) {
                throw new Rejected(Rejection::Validation, violations: [['field' => 'scheduledAt', 'code' => 'past']]);
            }
            $actual = array_sum($this->audience->perLocale(CampaignTarget::fromStored($campaign->target())));

            if ($expected !== $actual) {
                throw new Rejected(Rejection::StateConflict, violations: [['field' => 'expectedRecipients', 'code' => 'count_changed', 'actual' => (string) $actual]]);
            }

            if (0 === $actual) {
                throw new Rejected(Rejection::StateConflict, violations: [['field' => 'expectedRecipients', 'code' => 'no_recipients']]);
            }
            $campaign->schedule($at, $actual, $actor, $now);
            $this->log('scheduled', $actor, $campaign, ['at' => $at->format(\DATE_ATOM), 'recipients' => $actual, 'lists' => \count($campaign->target()['lists'] ?? []), 'segment' => $campaign->target()['segment']['id'] ?? '']);
        });
    }

    public function pause(string $id, string $actor): void
    {
        $this->change($id, function (Campaign $campaign) use ($actor): void {
            $campaign->pause('operator', $this->clock->now());
            $this->log('paused', $actor, $campaign);
        });
    }

    /** A campaign that was paused by a safety stop or a paused account stays paused while the cause remains (409). */
    public function resume(string $id, string $actor): void
    {
        if ($this->holds->recoveryHeld()) {
            throw new Rejected(Rejection::StateConflict, violations: [['field' => 'status', 'code' => 'newsletter_recovery']]);
        }

        $blocked = $this->gate->blockedReason();

        if (null !== $blocked) {
            throw new Rejected(Rejection::StateConflict, violations: [['field' => 'status', 'code' => $blocked]]);
        }

        $this->change($id, function (Campaign $campaign) use ($actor): void {
            $campaign->resume($this->clock->now());
            $this->log('resumed', $actor, $campaign);
        });
    }

    public function cancel(string $id, string $actor): void
    {
        $this->change($id, function (Campaign $campaign) use ($actor): void {
            $campaign->cancel($this->clock->now());
            $this->log('cancelled', $actor, $campaign);
        });
    }

    /** @param \Closure(Campaign): void $action */
    private function change(string $id, \Closure $action): void
    {
        $this->transaction->runWriting(function () use ($id, $action): void {
            $campaign = $this->campaigns->byId($id) ?? throw new Rejected(Rejection::InvalidRequest);

            try {
                $action($campaign);
            } catch (\DomainException $state) {
                throw new Rejected(Rejection::StateConflict, previous: $state, violations: [['field' => 'status', 'code' => $state->getMessage()]]);
            }

            try {
                $this->campaigns->save($campaign);
            } catch (CampaignVersionConflict $conflict) {
                throw new Rejected(Rejection::VersionConflict, previous: $conflict);
            }
        });
    }

    /** @param array<string, string|int> $context */
    private function log(string $what, string $actor, Campaign $campaign, array $context = []): void
    {
        $this->securityLogger->info('Newsletter campaign ' . $what . '.', ['event' => 'newsletter_campaign_' . $what, 'actor' => $actor, 'campaign' => $campaign->id] + $context);
    }

    private function defaultLocale(): string
    {
        return ($this->brand)()->defaultLocale ?? throw new \LogicException('The site settings row is missing; run the seed.');
    }
}
