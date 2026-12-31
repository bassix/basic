<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

use App\Core\Identity\Application\Area\AreaLink;
use App\Core\Identity\Application\Area\AreaLinks;
use App\Core\Identity\Application\Area\LinkRecord;
use App\Core\Identity\Domain\Invitation;
use App\Core\Identity\Domain\LinkPurpose;
use App\Core\Identity\Domain\User;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\NotificationGuard;

/**
 * The invitation mail goes out only while its invitation could still be accepted (R-32-31 step 4): a revoked, renewed,
 * expired or otherwise dead invitation cancels the queued mail, so its link never reaches the inbox.
 */
final readonly class InvitationMailGuard implements NotificationGuard
{
    public function __construct(private Invitations $invitations, private Users $users, private Clock $clock, private AreaLinks $areaLinks)
    {
    }

    public function refusal(string $occasion, string $recordId): ?string
    {
        $purpose = match ($occasion) {
            StaffInvitations::MAIL, 'account-invitation' => LinkPurpose::Invite,
            'account-confirm'                            => LinkPurpose::Confirm,
            'account-email-change'                       => LinkPurpose::EmailChange,
            default                                      => null,
        };

        if (!$purpose instanceof LinkPurpose) {
            return null;
        }

        if (LinkRecord::fromMailRecordId($recordId) instanceof LinkRecord) {
            // The link of a record an area keeps itself, such as a registration: the guard of that area judges it.
            return null;
        }
        $invitation = $this->invitations->byId($recordId);
        $user = $invitation instanceof Invitation ? $this->users->byId($invitation->userId) : null;
        $areaLink = $invitation instanceof Invitation && !$user instanceof User ? $this->areaLinks->byId($recordId) : null;

        if ($areaLink instanceof AreaLink) {
            // A link of an area whose accounts are not staff accounts (plan 31, section 11). Here the row decides.
            // What only the account of the area can say (allowed, still at the version of the link) is asked by the
            // guard of that area with the rule its page uses, for the customer area `EmailChangeMailGuard` and
            // `PasswordLinkMailGuard`.
            return $areaLink->alive($purpose, $this->clock->now()) ? null : 'invitation_ended';
        }
        $reason = $invitation instanceof Invitation ? $invitation->refusal($user, $this->clock->now(), $purpose) : 'unknown';

        return null === $reason ? null : 'invitation_' . $reason;
    }
}
