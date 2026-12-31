<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

use App\Core\Mail\Application\MailAdmission as SharedMailAdmission;
use App\Core\Mail\Application\MailDispatcher;
use App\Core\Mail\Application\MailHistory;
use App\Core\Shared\Application\AntiSpam\AntiSpamSettings;
use App\Core\Shared\Application\NotificationRequest;
use App\Core\Shared\Application\QueueBacklog;
use App\Core\Shared\Application\Transaction;
use Symfony\Component\Lock\LockFactory;

/** Identity retains private erasure evidence while sharing the mail admission fence with other producers. */
final readonly class MailAdmission
{
    private SharedMailAdmission $shared;

    public function __construct(
        MailDispatcher $dispatcher,
        QueueBacklog $queue,
        AntiSpamSettings $settings,
        Transaction $transaction,
        LockFactory $locks,
        private ResetMailRecords $privateRecords,
        private MailHistory $history,
    ) {
        $this->shared = new SharedMailAdmission($dispatcher, $queue, $settings, $transaction, $locks);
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
        return $this->shared->within($work);
    }

    /**
     * @param list<string> $recordIds
     *
     * @return array<string, string> the state of the newest mail of each record
     */
    public function deliveriesOf(string $occasion, array $recordIds): array
    {
        return $this->history->deliveriesOf($occasion, $recordIds);
    }

    /** When the last mail of this occasion was queued for the account that went out or is on its way; null when there was none. */
    public function lastOf(string $occasion, string $accountId): ?\DateTimeImmutable
    {
        return $this->history->lastToAccount($occasion, $accountId);
    }

    /** @param list<NotificationRequest> $mails */
    public function fits(array $mails): bool
    {
        return $this->shared->fits($mails);
    }

    /** @param list<NotificationRequest> $mails */
    public function dispatch(array $mails, ?string $privateOwnerId = null, ?string $ownerEntry = null): void
    {
        foreach ($mails as $mail) {
            if (null !== $privateOwnerId && !isset($mail->fields['accountOwnerId'])) {
                // This association never enters a payload, outbox projection, mail or export.
                $this->privateRecords->remember($mail->recordId, $privateOwnerId, $ownerEntry);
            }
        }
        $this->shared->dispatch($mails);
    }
}
