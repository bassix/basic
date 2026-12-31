<?php

declare(strict_types=1);

namespace App\Core\Identity\Infrastructure;

use App\Core\Identity\Application\AcceptInvitation;
use App\Core\Identity\Application\MailAdmission;
use App\Core\Identity\Application\StaffMails;
use App\Core\Identity\Application\StaffNotices;
use App\Core\Identity\Application\Users;
use App\Core\Identity\Domain\User;
use App\Core\Shared\Application\AntiSpam\BudgetCheck;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Uid\Uuid;

final readonly class IdentityStaffNotices implements StaffNotices
{
    public function __construct(private Users $users, private StaffMails $mails, private MailAdmission $admission, private LockFactory $locks)
    {
    }

    public function within(\Closure $work, ?string $accountId = null): mixed
    {
        // Account lock before the admission lock, the order of ChangeOwnPassword; StaffAccess takes only the account locks.
        $lock = null === $accountId ? null : $this->locks->createLock(AcceptInvitation::lockKey($accountId));
        $lock?->acquire(true);

        try {
            return $this->admission->within($work);
        } finally {
            $lock?->release();
        }
    }

    public function queue(string $accountId, string $occasion, array $fields, ?string $recordId = null): bool
    {
        $user = $this->users->byId($accountId);

        if (!$user instanceof User) {
            return false;
        }
        $mail = [$this->mails->to($user, $occasion, $recordId ?? Uuid::v7()->toRfc4122(), $fields)];

        if (!$this->admission->fits($mail)) {
            throw new Rejected(Rejection::RateLimited, BudgetCheck::RETRY_AFTER);
        }
        $this->admission->dispatch($mail);

        return true;
    }
}
