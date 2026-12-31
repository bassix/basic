<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Application;

use App\Core\Mail\Application\MailDispatcher;
use App\Core\Newsletter\Domain\ConsentRecord;
use App\Core\Newsletter\Domain\Subscriber;
use App\Core\Shared\Application\AntiSpam\AntiSpamSettings;
use App\Core\Shared\Application\QueueBacklog;
use App\Core\Shared\Application\Transaction;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\Lock\LockFactory;

/**
 * Queues waiting sign-ups from their reserved share before imports take the bulk share (R-30-22). The queue stays below
 * half its limit, leaving room for contact, reset and invitation mails. Imports never touch the public sign-up budget;
 * their own hourly cap (`app.newsletter.budgets.waiting`) also bounds the rate. Returning subscribers keep their consent
 * history; rows that never confirmed remain subject to pending retention.
 */
final readonly class SendWaitingConfirmations
{
    public function __construct(
        private Subscribers $subscribers,
        private NewsletterBudgets $budgets,
        private ConfirmationMails $confirmations,
        private MailDispatcher $mails,
        private QueueBacklog $queue,
        private AntiSpamSettings $settings,
        private NewsletterQuota $quota,
        private Transaction $transaction,
        #[Autowire(service: 'app.limiter_lock_factory')]
        private LockFactory $locks,
    ) {
    }

    /** @return int the number of mails queued */
    public function __invoke(): int
    {
        $sent = 0;

        // Sign-up rows first, from their own share; imports use the bulk share and their hourly cap.
        foreach ([ConsentRecord::SOURCE_FORM, ConsentRecord::SOURCE_IMPORT] as $source) {
            foreach ($this->subscribers->unmailed($this->room($source), $source) as $candidate) {
                $lock = $this->locks->createLock(QueueBacklog::ADMISSION_LOCK, QueueBacklog::ADMISSION_LOCK_TTL);
                $lock->acquire(true);

                try {
                    $subscriberLock = $this->locks->createLock('newsletter-subscriber-' . $candidate->id);
                    $subscriberLock->acquire(true);

                    try {
                        $result = $this->transaction->runWriting(fn (): ?bool => $this->send($candidate->id, $source));
                    } finally {
                        $subscriberLock->release();
                    }
                } finally {
                    $lock->release();
                }

                if (null === $result) {
                    break;
                }
                $sent += (int) $result;
            }
        }

        return $sent;
    }

    private function room(string $source): int
    {
        $share = ConsentRecord::SOURCE_FORM === $source ? $this->quota->signupRemaining() : $this->quota->remaining();

        return max(0, min(intdiv($this->settings->queueMax(), 2) - $this->queue->queued(), $share));
    }

    /** Null stops this share; false skips a subscriber whose eligibility changed before admission. */
    private function send(string $id, string $source): ?bool
    {
        if (0 === $this->room($source)) {
            return null;
        }
        $subscriber = array_first($this->subscribers->unmailed(1, $source, $id));

        if (!$subscriber instanceof Subscriber) {
            return false;
        }
        $admitted = ConsentRecord::SOURCE_FORM === $source ? $this->budgets->admitMail() : $this->budgets->admitWaiting();

        if (!$admitted) {
            return null;
        }
        $mail = $this->confirmations->prepare($subscriber);
        $this->subscribers->save($subscriber);
        $this->mails->dispatch($mail);

        return true;
    }
}
