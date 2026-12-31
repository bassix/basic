<?php

declare(strict_types=1);

namespace App\Core\Identity\Application\Area;

use App\Core\Identity\Application\SignedInDeviceRecord;
use App\Core\Identity\Application\SignedInDevices;
use App\Core\Shared\Application\Clock;

/**
 * The signed-in devices of the accounts of one area (plan 31, section 11, R-31-21), published for the customer area.
 * The device store behind it is bound to the entry of the area, and every method names the account: nothing here
 * reads, counts or ends a device of another account or of another area.
 */
final readonly class AccountDevices
{
    public const int PAGE_SIZE = SignedInDevices::PAGE_SIZE;

    /** A device without "stay signed in" lives as long as its session, twelve hours after its last use. */
    public const int SESSION_LIFETIME = 43200;

    public function __construct(private SignedInDevices $devices, private Clock $clock)
    {
    }

    /** The live devices of the account at its current security version, the device of this session first. */
    public function page(string $accountId, int $page, ?string $current): AreaDevicePage
    {
        $now = $this->clock->now()->getTimestamp();
        $total = $this->devices->countFor($accountId, $now);
        $pages = max(1, (int) ceil($total / self::PAGE_SIZE));
        $page = min(max(1, $page), $pages);
        $items = array_map(
            static fn (SignedInDeviceRecord $row): AreaDevice => new AreaDevice($row->id, $row->label, $row->createdAt, $row->lastUsedAt, $row->rememberUntil, $row->id === $current),
            $this->devices->forUser($accountId, $now, $page, $current),
        );

        return new AreaDevicePage($items, $total, $page, $pages);
    }

    public function has(string $id, string $accountId): bool
    {
        return $this->devices->find($id, $accountId) instanceof SignedInDeviceRecord;
    }

    public function end(string $id, string $accountId): void
    {
        $this->devices->remove($id, $accountId);
    }

    /** Ends every device of the account, or every one but `$except`. Their sessions end at their next request. */
    public function endAll(string $accountId, ?string $except = null): void
    {
        $this->devices->removeFor($accountId, $except);
    }

    /**
     * A change that raises the security version ends every device of the account but the one of the session that made
     * it: that one moves to the new version, without its remembered sign-in, in one statement that also decides
     * whether it is still there. False when it is not, after a sign-out that ran while the change was on its way:
     * then no device of the account is left, and the caller must not start a session. Inside the caller's
     * transaction, after the statement that raised the version.
     *
     * @param ?string $deviceId the device of the caller's session; null when the caller is not signed in to the account
     */
    public function endAllKeeping(string $accountId, ?string $deviceId, int $from, int $to): bool
    {
        $now = $this->clock->now()->getTimestamp();
        $kept = null !== $deviceId && $this->devices->keep($deviceId, $accountId, $from, $to, $now, $now + self::SESSION_LIFETIME);
        $this->devices->removeFor($accountId, $kept ? $deviceId : null);

        return $kept;
    }
}
