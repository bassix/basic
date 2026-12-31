<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

use App\Core\Mail\Application\ForgetMailRecords;
use App\Core\Shared\Application\NotificationErasureGuard;
use App\Core\Shared\Application\Transaction;
use Psr\Log\LoggerInterface;

/** Private evidence also closes admission races after deliberate erasure, before delivery or during restore replay. */
final readonly class ResetMailErasures implements NotificationErasureGuard
{
    private const array OCCASIONS = [
        ...StaffMails::NEUTRAL_NOTICES,
        RequestPasswordReset::NOTICE,
        'account-closed',
    ];

    public function __construct(
        private ResetMailRecords $records,
        private ForgetMailRecords $mails,
        private Transaction $transaction,
        private LoggerInterface $securityLogger,
    ) {
    }

    public function eraseIfOrphaned(string $recordId): bool
    {
        $userId = $this->records->orphanedOwnerOf($recordId);

        if (null === $userId) {
            return false;
        }
        $this->transaction->runWriting(fn () => $this->forgetFor($userId));
        $this->securityLogger->info('Orphaned identity mail erased.', [
            'event' => 'identity_mail_erased', 'recordId' => $recordId,
        ]);

        return true;
    }

    public function eraseOrphans(): void
    {
        foreach ($this->records->orphanedRecordIds() as $recordId) {
            $this->eraseIfOrphaned($recordId);
        }
    }

    /** In the deletion transaction, anonymise the mails before removing their private associations. */
    public function forgetFor(string $userId, bool $filesNow = true): void
    {
        foreach ($this->records->batchesFor($userId) as $ids) {
            foreach (self::OCCASIONS as $occasion) {
                $this->mails->forget($occasion, $ids, filesNow: $filesNow);
            }
        }
        $this->records->deleteFor($userId);
    }
}
