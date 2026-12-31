<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Application;

use App\Core\Mail\Application\MailDispatcher;
use App\Core\Mail\Application\MailSuppressionLookup;
use App\Core\Newsletter\Domain\ConsentRecord;
use App\Core\Newsletter\Domain\Subscriber;
use App\Core\Newsletter\Domain\SubscriberStatus;
use App\Core\Shared\Application\AntiSpam\AntiSpamSettings;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\MailConfiguration;
use App\Core\Shared\Application\NotificationRequest;
use App\Core\Shared\Application\QueueBacklog;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\Transaction;
use App\Core\Site\Application\SiteBrandReader;
use Psr\Log\LoggerInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Uid\Uuid;

/**
 * What the operator does with one subscriber by hand (R-30-20, `newsletter.subscribers.write`): add a person, change their
 * lists, block them. A person added by hand starts `pending` exactly like an import row: the double opt-in mail goes through the
 * shared newsletter quota and the queue room, and a person who finds no room is mailed by the waiting-row task later; nobody is
 * ever confirmed without the link. A block is final for the newsletter (no mail again, not even a new sign-up) and keeps its reason as a consent record.
 */
final readonly class ManageSubscribers
{
    public const int REASON_MAX = 250;

    public function __construct(
        private Subscribers $subscribers,
        private EraseSubscriber $erase,
        private ConsentRecords $consents,
        private NewsletterLists $lists,
        private NewsletterErasures $erasures,
        private NewsletterTokens $tokens,
        private ConfirmationMails $confirmations,
        private MailSuppressionLookup $suppressions,
        private MailDispatcher $mails,
        private QueueBacklog $queue,
        private AntiSpamSettings $settings,
        private NewsletterQuota $quota,
        private Transaction $transaction,
        #[Autowire(service: 'app.limiter_lock_factory')]
        private LockFactory $locks,
        private SiteBrandReader $brand,
        private Clock $clock,
        private ListConsent $listConsent,
        private LoggerInterface $securityLogger,
    ) {
    }

    /**
     * @param array<array-key, mixed> $input `{email, locale?, lists?: [<id>]}`
     *
     * @return array{id: string, status: string, mailed: bool}
     */
    public function add(array $input, string $actor): array
    {
        if ([] !== array_diff(array_keys($input), ['email', 'locale', 'lists'])) {
            throw new Rejected(Rejection::InvalidRequest);
        }
        $email = \is_string($input['email'] ?? null) ? mb_strtolower(trim($input['email'])) : '';
        $brand = ($this->brand)() ?? throw new \LogicException('The site settings row is missing; run the seed.');
        $locale = $input['locale'] ?? $brand->defaultLocale;

        if ('' === $email || \strlen($email) > 254 || !MailConfiguration::isAddress($email)) {
            throw new Rejected(Rejection::Validation, violations: [['field' => 'email', 'code' => 'invalid']]);
        }

        if (!\is_string($locale) || !\in_array($locale, $brand->locales, true)) {
            throw new Rejected(Rejection::Validation, violations: [['field' => 'locale', 'code' => 'invalid']]);
        }
        $listIds = $this->knownLists($input['lists'] ?? []);

        if ($this->erasures->has($this->tokens->addressHash($email)) || $this->suppressions->isSuppressed($email) || $this->subscribers->byEmail($email) instanceof Subscriber) {
            // The reasons differ for the operator (not for a visitor): an erased person asked not to be kept, a suppressed address bounced or complained.
            throw new Rejected(Rejection::StateConflict, violations: [['field' => 'email', 'code' => $this->erasures->has($this->tokens->addressHash($email)) ? 'erased' : ($this->suppressions->isSuppressed($email) ? 'suppressed' : 'known')]]);
        }
        $lock = $this->locks->createLock(QueueBacklog::ADMISSION_LOCK, QueueBacklog::ADMISSION_LOCK_TTL);
        $lock->acquire(true);

        try {
            $result = $this->transaction->runWriting(function () use ($email, $locale, $listIds): array {
                $now = $this->clock->now();
                $subscriber = new Subscriber(Uuid::v7()->toRfc4122(), $email, $locale, hash('sha256', 'admin'), $now);
                $mail = null;

                if (min(intdiv($this->settings->queueMax(), 2) - $this->queue->queued(), $this->quota->remaining()) > 0) {
                    $mail = $this->confirmations->prepare($subscriber);
                }
                $this->subscribers->save($subscriber);
                $this->consents->add(new ConsentRecord(Uuid::v7()->toRfc4122(), $subscriber->id, ConsentRecord::PURPOSE_NEWSLETTER, ConsentRecord::REQUESTED, $subscriber->textVersion(), $locale, ConsentRecord::SOURCE_IMPORT, $now, 'added by hand'));
                $this->lists->replace($subscriber->id, $listIds, $now);
                $this->listConsent->changed($subscriber, [], $listIds, ConsentRecord::SOURCE_ADMIN, $now);

                if ($mail instanceof NotificationRequest) {
                    $this->mails->dispatch($mail);
                }

                return ['id' => $subscriber->id, 'status' => $subscriber->status()->value, 'mailed' => $mail instanceof NotificationRequest];
            });
        } finally {
            $lock->release();
        }
        $this->securityLogger->info('Newsletter subscriber added by hand.', ['event' => 'newsletter_subscriber_added', 'actor' => $actor, 'subscriber' => $result['id']]);

        return $result;
    }

    /** @param mixed $listIds `[<list id>]`; the memberships become exactly these */
    public function setLists(string $id, mixed $listIds, string $actor): bool
    {
        $ids = $this->knownLists($listIds);

        return $this->locked($id, function (Subscriber $subscriber) use ($ids, $actor): void {
            $now = $this->clock->now();
            $before = $this->lists->listsOf($subscriber->id);
            $this->lists->replace($subscriber->id, $ids, $now);
            $this->listConsent->changed($subscriber, $before, $ids, ConsentRecord::SOURCE_ADMIN, $now);
            $this->securityLogger->info('Newsletter memberships changed.', ['event' => 'newsletter_memberships_changed', 'actor' => $actor, 'subscriber' => $subscriber->id, 'lists' => \count($ids)]);
        });
    }

    /** Idempotent: a blocked subscriber stays blocked and gets no second record. False for an unknown id. */
    public function block(string $id, mixed $reason, string $actor): bool
    {
        if (!\is_string($reason) || '' === trim($reason) || mb_strlen($reason) > self::REASON_MAX || 1 === preg_match('/[\x00-\x1F\x7F]/', $reason)) {
            throw new Rejected(Rejection::Validation, violations: [['field' => 'reason', 'code' => 'invalid']]);
        }

        return $this->locked($id, function (Subscriber $subscriber) use ($reason, $actor): void {
            if ($subscriber->block()) {
                $this->subscribers->save($subscriber);
                $this->consents->add(new ConsentRecord(Uuid::v7()->toRfc4122(), $subscriber->id, ConsentRecord::PURPOSE_NEWSLETTER, ConsentRecord::BLOCKED, $subscriber->textVersion(), $subscriber->locale(), ConsentRecord::SOURCE_ADMIN, $this->clock->now(), trim($reason)));
                $this->securityLogger->info('Newsletter subscriber blocked.', ['event' => 'newsletter_subscriber_blocked', 'actor' => $actor, 'subscriber' => $subscriber->id]);
            }
        });
    }

    public function trash(string $id, string $actor): bool
    {
        return $this->locked($id, function (Subscriber $subscriber) use ($actor): void {
            $subscriber->trash();
            $this->subscribers->save($subscriber);
            $this->securityLogger->info('Newsletter subscriber moved to trash.', ['event' => 'newsletter_subscriber_trashed', 'actor' => $actor, 'subscriber' => $subscriber->id]);
        }, true);
    }

    public function restore(string $id, string $actor): bool
    {
        return $this->locked($id, function (Subscriber $subscriber) use ($actor): void {
            $subscriber->restore($this->clock->now());
            $this->subscribers->save($subscriber);
            $this->securityLogger->info('Newsletter subscriber restored.', ['event' => 'newsletter_subscriber_restored', 'actor' => $actor, 'subscriber' => $subscriber->id]);
        }, true, true);
    }

    /** Never resolve a queued selection by address. It may now belong to a new subscription. */
    public function eraseSelected(string $id): void
    {
        $this->locked($id, $this->erase->eraseSelected(...), true);
    }

    public function delete(string $id, string $actor): bool
    {
        return $this->locked($id, function (Subscriber $subscriber) use ($actor): void {
            $this->erase->eraseById($subscriber->id, $actor);
        }, true, true);
    }

    /** @param \Closure(Subscriber): void $action */
    private function locked(string $id, \Closure $action, bool $trashAction = false, bool $requireTrash = false): bool
    {
        $admission = $this->locks->createLock(QueueBacklog::ADMISSION_LOCK, QueueBacklog::ADMISSION_LOCK_TTL);
        $admission->acquire(true);
        $lock = $this->locks->createLock('newsletter-subscriber-' . $id);
        $lock->acquire(true);

        try {
            $subscriber = $this->subscribers->byId($id);

            if (!$subscriber instanceof Subscriber) {
                return false;
            }

            if (($requireTrash && SubscriberStatus::Trash !== $subscriber->status()) || (!$trashAction && SubscriberStatus::Trash === $subscriber->status())) {
                throw new Rejected(Rejection::StateConflict);
            }

            return $this->transaction->runWriting(function () use ($subscriber, $action): bool {
                $action($subscriber);

                return true;
            });
        } finally {
            $lock->release();
            $admission->release();
        }
    }

    /** @return list<string> the ids, every one of an existing list */
    private function knownLists(mixed $listIds): array
    {
        if (!\is_array($listIds) || !array_is_list($listIds) || \count($listIds) > 100) {
            throw new Rejected(Rejection::Validation, violations: [['field' => 'lists', 'code' => 'invalid']]);
        }
        $known = array_map(static fn (\App\Core\Newsletter\Domain\NewsletterList $list): string => $list->id, $this->lists->all());

        foreach ($listIds as $id) {
            if (!\is_string($id) || !\in_array($id, $known, true)) {
                throw new Rejected(Rejection::Validation, violations: [['field' => 'lists', 'code' => 'unknown_list']]);
            }
        }

        return array_values(array_unique($listIds));
    }
}
