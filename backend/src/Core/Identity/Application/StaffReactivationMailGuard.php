<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

use App\Core\Identity\Application\Area\LinkRecord;
use App\Core\Identity\Domain\User;
use App\Core\Identity\Domain\UserStatus;
use App\Core\Shared\Application\NotificationDeliveryGuard;
use Symfony\Component\Lock\LockFactory;

final readonly class StaffReactivationMailGuard implements NotificationDeliveryGuard
{
    public const string MAIL = 'account-reactivated';

    public function __construct(private Users $users, private LockFactory $locks, private SaveAccessChange $changes)
    {
    }

    /** The customer area uses the same occasion with a dot. An underscore keeps the two account spaces separate. */
    public static function recordId(User $user): string
    {
        return str_replace('.', '_', new LinkRecord($user->id, $user->securityVersion())->mailRecordId());
    }

    public function deliveryLocks(string $occasion, string $recordId): array
    {
        if (self::MAIL !== $occasion || !str_contains($recordId, '_')) {
            return [];
        }
        $record = LinkRecord::fromMailRecordId(str_replace('_', '.', $recordId));

        return $record instanceof LinkRecord ? [
            $this->locks->createLock(AcceptInvitation::lockKey($record->id)),
            $this->changes->deliveryLock($record->id),
        ] : [];
    }

    public function refusal(string $occasion, string $recordId): ?string
    {
        if (self::MAIL !== $occasion || LinkRecord::fromMailRecordId($recordId) instanceof LinkRecord) {
            return null;
        }

        $record = LinkRecord::fromMailRecordId(str_replace('_', '.', $recordId));

        // Older staff notices have an opaque UUID. Their security version cannot be verified.
        if (!$record instanceof LinkRecord) {
            return 'account_changed';
        }
        $user = $this->users->byId($record->id);

        if (!$user instanceof User || UserStatus::Active !== $user->status()) {
            return 'account_inactive';
        }

        return $user->securityVersion() === $record->generation ? null : 'account_changed';
    }
}
