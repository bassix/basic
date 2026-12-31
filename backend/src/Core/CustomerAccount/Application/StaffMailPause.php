<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Application;

use App\Core\Identity\Application\Area\AccountMails;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;

/**
 * Fifteen minutes between two mails of the same kind that staff send to one account (plan 31, L-STAFFMAIL): the
 * invitation again, and the notice of a reactivation. The first invitation has none before it. Unlike a cooldown of a
 * visitor this one is said aloud, with the time that is left. A mail that reached nobody does not count, nor does an
 * invitation whose link has ended, nor a notice that still waits: it belongs to an earlier reactivation, and its guard
 * refuses it. Asked under the customer's lock.
 */
final readonly class StaffMailPause
{
    public const int SECONDS = 900;

    /** The violation that tells this refusal from a full mail queue. */
    private const array RECENT = [['field' => 'mail', 'code' => 'recent']];

    public function __construct(private AccountMails $mails, private InvitationStates $invitations, private Clock $clock)
    {
    }

    /** @throws Rejected 429 with the seconds until the next one */
    public function beforeInvitation(string $accountId): void
    {
        $this->require($this->invitations->lastSent($accountId));
    }

    /** @throws Rejected 429 with the seconds until the next one */
    public function beforeNotice(string $occasion, string $accountId): void
    {
        $this->require($this->mails->lastOf($occasion, $accountId));
    }

    public static function refused(Rejected $refusal): bool
    {
        return self::RECENT === $refusal->violations;
    }

    private function require(?\DateTimeImmutable $last): void
    {
        $left = $last instanceof \DateTimeImmutable ? $last->getTimestamp() + self::SECONDS - $this->clock->now()->getTimestamp() : 0;

        if ($left > 0) {
            throw new Rejected(Rejection::RateLimited, $left, violations: self::RECENT);
        }
    }
}
