<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

use App\Core\Shared\Application\AntiSpam\AntiSpamSettings;
use App\Core\Shared\Application\NotificationRequest;
use App\Core\Shared\Application\QueueBacklog;
use App\Core\Shared\Application\Transaction;
use Symfony\Component\Lock\LockFactory;

/**
 * Shared mail admission (R-95-18): the caller's work runs in one transaction under the admission lock
 * every mail producer takes (QueueBacklog::ADMISSION_LOCK), so a set checked with `fits()` and queued with `dispatch()`
 * commits before another producer counts the queue. The transaction writes from its first statement, so its reads
 * never block its own writes behind a concurrent limiter or worker write on SQLite (R-95-34).
 * Only mails the dispatcher would really create count: a request
 * whose intent is already queued (a repeated notice) takes no room. Acquire comment admission or identity account
 * locks before this fence; work inside it never acquires those locks. Release the fence only after the outer commit.
 */
final readonly class MailAdmission
{
    public function __construct(
        private MailDispatcher $dispatcher,
        private QueueBacklog $queue,
        private AntiSpamSettings $settings,
        private Transaction $transaction,
        private LockFactory $locks,
    ) {
    }

    /**
     * @template T
     *
     * @param \Closure(): T $work
     *
     * @return T
     */
    public function within(\Closure $work): mixed
    {
        $lock = $this->locks->createLock(QueueBacklog::ADMISSION_LOCK, QueueBacklog::ADMISSION_LOCK_TTL);
        $lock->acquire(true);

        try {
            return $this->transaction->runWriting($work);
        } finally {
            $lock->release();
        }
    }

    /** @param list<NotificationRequest> $mails */
    public function fits(array $mails): bool
    {
        $new = array_filter($mails, $this->dispatcher->isNew(...));

        return $this->queue->queued() + \count($new) <= $this->settings->queueMax();
    }

    /** @param list<NotificationRequest> $mails */
    public function dispatch(array $mails): void
    {
        foreach ($mails as $mail) {
            $this->dispatcher->dispatch($mail);
        }
    }
}
