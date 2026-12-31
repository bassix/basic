<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Application;

use App\Core\Mail\Application\MailDispatcher;
use App\Core\Mail\Application\MailSuppressionLookup;
use App\Core\Newsletter\Domain\ConsentRecord;
use App\Core\Newsletter\Domain\Subscriber;
use App\Core\Newsletter\Domain\SubscriberName;
use App\Core\Newsletter\Domain\SubscriberStatus;
use App\Core\Shared\Application\AntiSpam\AntiSpamSettings;
use App\Core\Shared\Application\AntiSpam\Submission;
use App\Core\Shared\Application\AntiSpam\TokenCheck;
use App\Core\Shared\Application\BrandingSnapshot;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\FieldSealer;
use App\Core\Shared\Application\FormToken;
use App\Core\Shared\Application\FormTokens;
use App\Core\Shared\Application\MailConfiguration;
use App\Core\Shared\Application\NotificationRequest;
use App\Core\Shared\Application\QueueBacklog;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\Transaction;
use App\Core\Site\Application\OperatorMailFooter;
use App\Core\Site\Application\SiteBrand;
use App\Core\Site\Application\SiteBrandReader;
use Psr\Log\LoggerInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Uid\Uuid;

/**
 * The public sign-up behind `POST /api/newsletter/subscribe` (R-30-11, R-30-12, R-30-13) in the order of the contact
 * form (R-95-10, R-95-11): honeypot, form token (purpose `newsletter`, minimum time), limits per client and per address,
 * validation, then the work. The honeypot, a form that was too fast and an exhausted limit leave without any trace and
 * answer exactly like a stored sign-up; only a malformed token or malformed fields are refused, and those do not depend
 * on whether the address is known. What happens afterwards never shows: a new address becomes `pending` and gets the
 * confirmation mail (kind `newsletter_confirm`); a `pending` or `unsubscribed` one gets a fresh link after the 24 hour
 * cooldown; a trashed address can restart immediately. Live `confirmed`,
 * `bounced`, `blocked` and suppressed addresses get nothing. The mail goes only to the submitted
 * address, inside the global mail budget and the queue budget, and the consent request is recorded with the version of
 * the text the visitor saw. Admission and storage run under the admission lock every mail producer takes.
 */
final readonly class SubscribeToNewsletter
{
    public const int TEXT_MAX = 4000;

    public const string MAIL = 'newsletter_confirm';

    public function __construct(
        private FormTokens $formTokens,
        private NewsletterBudgets $budgets,
        private NewsletterQuota $quota,
        #[Autowire('%app.newsletter.signup_waiting_max%')]
        private int $waitingMax,
        private NewsletterTokens $tokens,
        private Subscribers $subscribers,
        private ConsentRecords $consents,
        private NewsletterLists $lists,
        private MailSuppressionLookup $suppressions,
        private MailDispatcher $mails,
        private QueueBacklog $queue,
        private AntiSpamSettings $settings,
        private Transaction $transaction,
        #[Autowire(service: 'app.limiter_lock_factory')]
        private LockFactory $locks,
        private SiteBrandReader $brand,
        private OperatorMailFooter $footer,
        private FieldSealer $sealer,
        private Clock $clock,
        private LoggerInterface $abuseLogger,
    ) {
    }

    /** @throws Rejected a malformed or expired token, a malformed field (422), or an unavailable limiter store (503) */
    /** @param list<string> $lists the ids of the public lists the visitor ticked; any other id is ignored */
    public function __invoke(Submission $submission, array $lists = [], mixed $name = null): void
    {
        if ('' !== $submission->honeypot) {
            $this->drop('honeypot');

            return;
        }

        if (!$submission->token instanceof FormToken) {
            throw new Rejected(Rejection::TokenInvalid);
        }
        $this->formTokens->verify(FormTokens::NEWSLETTER, $submission->token);

        if ($this->clock->now()->getTimestamp() - $submission->token->ts0 < TokenCheck::MINIMUM_SECONDS) {
            $this->drop('too_fast');

            return;
        }

        if (!$this->budgets->admitSignup($submission->client, $submission->email)) {
            $this->drop('rate_limited');

            return;
        }

        $brand = ($this->brand)() ?? throw new \LogicException('The site settings row is missing; run the seed.');
        $violations = $this->violations($submission);

        // Keep the raw JSON type until validation, after all quiet anti-spam exits. Submission only carries strings.
        try {
            if (null !== $name && !\is_string($name)) {
                throw new \InvalidArgumentException('Subscriber name must be a string or null.');
            }
            $name = SubscriberName::normalize($name);
        } catch (\InvalidArgumentException) {
            $name = null;
            $violations[] = ['field' => 'name', 'code' => 'invalid'];
        }

        if ([] !== $violations) {
            throw new Rejected(Rejection::Validation, violations: $violations);
        }
        $address = mb_strtolower(trim($submission->email));
        $locale = \in_array($submission->locale, $brand->locales, true) ? $submission->locale : $brand->defaultLocale;

        if ($this->suppressions->isSuppressed($address)) {
            $this->drop('suppressed');

            return;
        }
        $lock = $this->locks->createLock(QueueBacklog::ADMISSION_LOCK, QueueBacklog::ADMISSION_LOCK_TTL);
        $lock->acquire(true);

        try {
            $reason = $this->transaction->runWriting(fn (): ?string => $this->plan($address, $locale, hash('sha256', $submission->fields['consentText'] ?? ''), $brand, $lists, $name));
        } finally {
            $lock->release();
        }

        if (null !== $reason) {
            $this->drop($reason);
        }
    }

    /** @return string|null why nothing was sent, null when the confirmation mail was queued */
    /** @param list<string> $lists */
    private function plan(string $address, string $locale, string $textVersion, SiteBrand $brand, array $lists, ?string $name): ?string
    {
        $now = $this->clock->now();
        $subscriber = $this->subscribers->byEmail($address);
        $returning = $subscriber instanceof Subscriber && \in_array($subscriber->status(), [SubscriberStatus::Unsubscribed, SubscriberStatus::Trash], true);

        if ($subscriber instanceof Subscriber && !$subscriber->wantsConfirmationMail($now)) {
            return 'known';
        }

        // Sign-up confirmations own a share of the newsletter quota that campaigns and imports cannot take. When it is used up
        // (or the queue is full), the row is kept unmailed and `SendWaitingConfirmations` mails it later: a visitor is never dropped.
        // Every sign-up that stores a row or sends a mail is charged to the global public budget (100 an hour), mailed or not, and
        // the number of waiting rows is capped: a flood from many clients cannot grow the table (the answer stays the same 202).
        $room = $this->queue->queued() + 1 <= $this->settings->queueMax() && $this->quota->signupRemaining() > 0;

        // An already waiting row consumes neither another slot nor a mail. Client/address limits still ran above.
        // Once capacity is available the normal admission below charges its actual confirmation attempt.
        if (!$room && $subscriber instanceof Subscriber && !$returning && !$subscriber->confirmedAt() instanceof \DateTimeImmutable && 0 === $subscriber->mailsSent()) {
            return 'waiting';
        }

        if (!$this->budgets->admitMail()) {
            return $this->refuse('mail_budget');
        }

        if (!$room) {
            if ($subscriber instanceof Subscriber && !$returning) {
                return $subscriber->confirmedAt() instanceof \DateTimeImmutable || $subscriber->mailsSent() > 0 ? $this->refuse('mail_budget') : 'waiting';
            }

            if ($this->subscribers->countUnmailed(ConsentRecord::SOURCE_FORM) >= $this->waitingMax) {
                return $this->refuse('waiting_full');
            }

            if (!$subscriber instanceof Subscriber) {
                $subscriber = new Subscriber(Uuid::v7()->toRfc4122(), $address, $locale, $textVersion, $now);
                $subscriber->changeName($name);
            }
            $subscriber->awaitConfirmation($locale, $textVersion);
            $this->subscribers->save($subscriber);
            $this->consents->add(new ConsentRecord(Uuid::v7()->toRfc4122(), $subscriber->id, ConsentRecord::PURPOSE_NEWSLETTER, ConsentRecord::REQUESTED, $textVersion, $locale, ConsentRecord::SOURCE_FORM, $now));
            $this->join($subscriber, $lists, $now, $returning);

            return 'waiting';
        }

        // Public retries never alter the owner's name, even when restarting consent after withdrawal.
        if (!$subscriber instanceof Subscriber) {
            $subscriber = new Subscriber(Uuid::v7()->toRfc4122(), $address, $locale, $textVersion, $now);
            $subscriber->changeName($name);
        }
        $token = $this->tokens->issueConfirmation();
        $subscriber->requestConsent($token['hash'], $locale, $textVersion, $now);
        $mail = new NotificationRequest(
            self::MAIL,
            Subscriber::recordId($subscriber->id, $subscriber->mailsSent()),
            'visitor',
            $address,
            $locale,
            new BrandingSnapshot($brand->siteName, $brand->defaultLocale, $brand->locales, $brand->themePrimary, $brand->themeSecondary, $brand->themeTertiary, operatorFooter: ($this->footer)($brand->locales)),
            ['link' => $this->sealer->seal($this->tokens->confirmationLink($locale, $token['raw']))],
        );
        $this->subscribers->save($subscriber);
        $this->consents->add(new ConsentRecord(Uuid::v7()->toRfc4122(), $subscriber->id, ConsentRecord::PURPOSE_NEWSLETTER, ConsentRecord::REQUESTED, $textVersion, $locale, ConsentRecord::SOURCE_FORM, $now));
        $this->join($subscriber, $lists, $now, $returning);
        $this->mails->dispatch($mail);

        return null;
    }

    private function refuse(string $reason): string
    {
        $this->budgets->refuseSignup();

        return $reason;
    }

    /**
     * The visitor's ticks, public lists only (a private list is the operator's). A returning person's fresh choice replaces
     * their previous public memberships; pending retries add their ticks. Nobody is selectable before the link is used.
     *
     * @param list<string> $ids
     */
    private function join(Subscriber $subscriber, array $ids, \DateTimeImmutable $now, bool $returning): void
    {
        $public = array_map(static fn (\App\Core\Newsletter\Domain\NewsletterList $list): string => $list->id, array_filter($this->lists->all(), static fn (\App\Core\Newsletter\Domain\NewsletterList $list): bool => $list->isPublic()));
        $chosen = array_values(array_intersect($public, $ids));

        if ($returning || [] !== $chosen) {
            $before = $this->lists->listsOf($subscriber->id);
            $kept = $returning ? array_diff($before, $public) : $before;
            $this->lists->replace($subscriber->id, array_values(array_unique([...$kept, ...$chosen])), $now);
        }
    }

    /** @return list<array<string, string>> */
    private function violations(Submission $submission): array
    {
        $violations = [];
        $email = trim($submission->email);
        $text = $submission->fields['consentText'] ?? '';

        if ('' === $email) {
            $violations[] = ['field' => 'email', 'code' => 'required'];
        } elseif (\strlen($email) > 254 || !MailConfiguration::isAddress($email)) {
            $violations[] = ['field' => 'email', 'code' => 'invalid'];
        }

        if (!$submission->consent) {
            $violations[] = ['field' => 'consent', 'code' => 'required'];
        }

        if ('' === trim($text)) {
            $violations[] = ['field' => 'consentText', 'code' => 'required'];
        } elseif (mb_strlen($text) > self::TEXT_MAX) {
            $violations[] = ['field' => 'consentText', 'code' => 'too_long'];
        }

        return $violations;
    }

    /** One record on the abuse channel with the deciding reason, never a value, token or address. */
    private function drop(string $reason): void
    {
        $waiting = 'waiting' === $reason;
        $this->abuseLogger->info($waiting ? 'Newsletter confirmation waiting.' : 'Form submission refused.', ['event' => 'newsletter_submission', 'result' => $waiting ? 'waiting' : 'dropped', 'reason' => $reason]);
    }
}
