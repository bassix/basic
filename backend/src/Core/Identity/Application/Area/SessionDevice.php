<?php

declare(strict_types=1);

namespace App\Core\Identity\Application\Area;

/**
 * The device of the current session of one area (plan 31, section 11, R-31-21). Published for the customer area,
 * which binds its sessions to rows of `remember_device` the way staff sessions are bound. Every method acts on the
 * session of the current request and on the area the service was built for.
 */
interface SessionDevice
{
    /** Starts the device of this session for the account; a device the session held before is removed first. */
    public function start(string $accountId, int $securityVersion): void;

    /** Whether this session holds a live device of the account at this security version; a held device is touched. */
    public function holds(string $accountId, int $securityVersion): bool;

    /** The id of this session's device, null without one. */
    public function id(): ?string;

    /** Removes the device of this session, for a sign-out or a new sign-in. */
    public function end(): void;
}
