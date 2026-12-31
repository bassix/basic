<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

interface SignedInDevices
{
    public const int PAGE_SIZE = 20;

    /** How long a session lives after its last request, in seconds (R-95-30). */
    public const int SESSION_LIFETIME = 43200;

    public function add(SignedInDeviceRecord $device): void;
    public function find(string $id, string $userId): ?SignedInDeviceRecord;
    public function bySeries(string $series): ?SignedInDeviceRecord;

    /** @return list<SignedInDeviceRecord> */
    public function forUser(string $userId, int $now, int $page, ?string $current = null): array;
    public function countFor(string $userId, int $now): int;
    public function prune(string $userId, int $now, int $securityVersion): void;
    public function rememberedUntil(string $id, int $until): void;
    public function touch(string $id, int $now, int $expiresAt): void;
    public function remember(string $id, string $series, string $hash, int $now, int $expiresAt): void;
    public function rotate(string $series, string $oldHash, string $newHash, int $now, int $expiresAt): bool;
    public function remove(string $id, string $userId): void;

    /**
     * The device of the session that changed the account goes on for the security version the change wrote: one
     * statement moves the row from the version before to that one and takes its remember token away. False when the
     * row is gone or stands for another version, so a sign-out or an ending that came first has the last word.
     */
    public function keep(string $id, string $userId, int $from, int $to, int $now, int $expiresAt): bool;
    public function removeFor(string $userId, ?string $except = null): void;
    public function removeForEntry(string $userId, string $entry): void;
}
