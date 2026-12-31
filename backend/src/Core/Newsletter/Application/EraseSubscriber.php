<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Application;

use App\Core\Mail\Application\ForgetMailRecords;
use App\Core\Newsletter\Domain\Subscriber;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\QueueBacklog;
use App\Core\Shared\Application\Transaction;
use Psr\Log\LoggerInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\Lock\LockFactory;

/**
 * Deliberate erasure keeps the existing suppression and replay records (R-30-24).
 * Retention only moves never-confirmed subscribers to trash; only staff permanently erase them.
 */
final readonly class EraseSubscriber
{
    private const int BATCH = 500;

    /** Time one retention run may take. */
    private const int TRASH_SECONDS = 30;

    public function __construct(
        private Subscribers $subscribers,
        private ConsentRecords $consents,
        private NewsletterErasures $erasures,
        private NewsletterTokens $tokens,
        private ForgetMailRecords $mailRecords,
        private CampaignRecipients $campaignRecipients,
        private NewsletterLists $lists,
        private NewsletterErasureLedger $ledger,
        private Transaction $transaction,
        private Clock $clock,
        private LoggerInterface $securityLogger,
        #[Autowire(service: 'app.limiter_lock_factory')]
        private LockFactory $locks,
    ) {
    }

    /** The admin's erasure of one person by id; true when a subscriber was found. An unknown id changes nothing, so a repeated call is harmless. */
    public function eraseById(string $id, string $actor): bool
    {
        $subscriber = $this->subscribers->byId($id);

        if (!$subscriber instanceof Subscriber) {
            return false;
        }
        $this->erase($subscriber->email);
        $this->logErasure($id, $actor);

        return true;
    }

    /** The ledger already records this id. Only erase the subscriber restored from the backup. */
    public function replayErasure(string $id): bool
    {
        $subscriber = $this->subscribers->byId($id);

        if (!$subscriber instanceof Subscriber) {
            return false;
        }
        $this->transaction->runWriting(function () use ($subscriber): void {
            $this->forgetSubscriber($subscriber);
            $this->afterErasure($subscriber->email);
        });
        $this->logErasure($id, 'restore');

        return true;
    }

    /** The caller holds admission and the selected subscriber's lock. */
    public function eraseSelected(Subscriber $subscriber): void
    {
        $this->recordAndForget($subscriber);
        $this->afterErasure($subscriber->email);
    }

    public function erase(string $email): void
    {
        $address = mb_strtolower(trim($email));
        $this->transaction->runWriting(function () use ($address): void {
            $subscriber = $this->subscribers->byEmail($address);

            if ($subscriber instanceof Subscriber) {
                $this->recordAndForget($subscriber);
            }
            $this->afterErasure($address);
        });
    }

    /** Moves batches to trash for up to 30 seconds; no row or retained evidence is deleted. */
    public function trashPending(int $seconds = self::TRASH_SECONDS): int
    {
        $moved = 0;
        $deadline = $this->clock->now()->modify(\sprintf('%+d seconds', $seconds));

        do {
            $now = $this->clock->now();
            $before = $now->modify('-' . Subscriber::PENDING_RETENTION . ' seconds');
            $unmailedBefore = $now->modify('-' . 4 * Subscriber::PENDING_RETENTION . ' seconds');
            $signupBefore = $now->modify('-7 days');
            $expired = $this->subscribers->pendingSince($before, $unmailedBefore, $signupBefore, self::BATCH);

            foreach ($expired as $subscriber) {
                // Sign-up also uses admission to serialize state changes; release it before the next subscriber.
                $admission = $this->locks->createLock(QueueBacklog::ADMISSION_LOCK, QueueBacklog::ADMISSION_LOCK_TTL);
                $admission->acquire(true);

                try {
                    $subscriberLock = $this->locks->createLock('newsletter-subscriber-' . $subscriber->id);
                    $subscriberLock->acquire(true);

                    try {
                        $moved += $this->transaction->runWriting(function () use ($before, $unmailedBefore, $signupBefore, $subscriber): int {
                            // Re-read after locking, in a new transaction, so a concurrent confirmation cannot be trashed.
                            $current = array_first($this->subscribers->pendingSince($before, $unmailedBefore, $signupBefore, 1, $subscriber->id));

                            if (!$current instanceof Subscriber) {
                                return 0;
                            }
                            $current->trash();
                            $this->subscribers->save($current);

                            return 1;
                        });
                    } finally {
                        $subscriberLock->release();
                    }
                } finally {
                    $admission->release();
                }
            }
        } while (self::BATCH === \count($expired) && $this->clock->now() < $deadline);

        return $moved;
    }

    /** The subscriber is gone: a block names the address only if somebody else has it (#2848), and a restore erases the person again. */
    private function afterErasure(string $address): void
    {
        $this->mailRecords->forgetAddressesWithoutReason([$address]);
        $this->erasures->remember($this->tokens->addressHash($address), $this->clock->now());
    }

    private function logErasure(string $id, string $actor): void
    {
        $this->securityLogger->info('Newsletter subscriber erased.', ['event' => 'newsletter_erase', 'actor' => $actor, 'subscriber' => $id]);
    }

    private function recordAndForget(Subscriber $subscriber): void
    {
        $this->ledger->record($subscriber->id, $this->clock->now());
        $this->forgetSubscriber($subscriber);
    }

    private function forgetSubscriber(Subscriber $subscriber): void
    {
        $this->mailRecords->forget('newsletter_confirm', $subscriber->mailRecordIds());
        // The campaign mails of the person: their selection records and the mail metadata that names the address (R-30-24).
        $this->mailRecords->forget('newsletter', $this->campaignRecipients->removeOfSubscriber($subscriber->id));
        $this->lists->removeOfSubscriber($subscriber->id);
        $this->consents->deleteOf($subscriber->id);
        $this->subscribers->remove($subscriber);
    }
}
