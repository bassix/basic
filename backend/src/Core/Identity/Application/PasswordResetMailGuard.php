<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

use App\Core\Identity\Application\Area\AreaLink;
use App\Core\Identity\Application\Area\AreaResets;
use App\Core\Identity\Domain\LinkPurpose;
use App\Core\Identity\Domain\PasswordResetRequest;
use App\Core\Identity\Domain\User;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\NotificationGuard;

/** A queued reset mail is sent only while its link can still reset the original account's password. */
final readonly class PasswordResetMailGuard implements NotificationGuard
{
    public function __construct(private PasswordResetRequests $requests, private Users $users, private Clock $clock, private AreaResets $areaResets)
    {
    }

    public function refusal(string $occasion, string $recordId): ?string
    {
        if (RequestPasswordReset::MAIL !== $occasion) {
            return null;
        }
        $request = $this->requests->byId($recordId);
        $user = $request instanceof PasswordResetRequest ? $this->users->byId($request->userId) : null;
        $areaLink = $request instanceof PasswordResetRequest && !$user instanceof User ? $this->areaResets->byId($recordId) : null;

        if ($areaLink instanceof AreaLink) {
            // A link of an area whose accounts are not staff accounts (plan 31, section 11): its row decides, as in
            // InvitationMailGuard. Deactivation, trash, closing and a newer link all end the row. The account is asked by
            // the guard of that area, `PasswordLinkMailGuard`.
            return $areaLink->alive(LinkPurpose::Reset, $this->clock->now()) ? null : 'password_reset_ended';
        }
        $reason = $request instanceof PasswordResetRequest ? $request->refusal($user, $this->clock->now()) : 'unknown';

        return null === $reason ? null : 'password_reset_' . $reason;
    }
}
