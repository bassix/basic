<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

use App\Core\Identity\Domain\Invitation;
use App\Core\Identity\Domain\LinkPurpose;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Psr\Log\LoggerInterface;

/**
 * Tells the page behind an invitation link whether the link can still set a password, so a dead link shows "invalid or
 * expired" before anything is typed (R-32-31 step 5). Read-only: nothing is consumed or written. It takes a unit of the
 * check budget (not the redemption budget, R-95-35a2), looks the token up by its keyed hash and applies the same rules as
 * `AcceptInvitation`; every refusal is the same 410 `link_invalid`, so the answer says no more than the acceptance does.
 */
final readonly class CheckInvitation
{
    public function __construct(
        private Invitations $invitations,
        private Users $users,
        private LinkTokens $tokens,
        private LinkRedemptionBudget $budget,
        private Clock $clock,
        private LoggerInterface $securityLogger,
        private CustomerInvitationPolicy $customerPolicy,
    ) {
    }

    /** @throws Rejected 410 `link_invalid`, 429, 503 */
    public function __invoke(string $client, #[\SensitiveParameter] mixed $token, LinkPurpose $purpose = LinkPurpose::Invite): void
    {
        $this->budget->admit($purpose, $client);
        $hash = $this->tokens->hashOf($purpose, $token);
        $invitation = null === $hash ? null : $this->invitations->byTokenHash($hash);
        $user = $invitation instanceof Invitation ? $this->users->byId($invitation->userId) : null;
        $reason = $invitation instanceof Invitation && $this->customerPolicy->allows($user, $purpose)
            ? $invitation->refusal($user, $this->clock->now(), $purpose) : 'unknown';

        if (null !== $reason) {
            $userId = $invitation instanceof Invitation ? $invitation->userId : 'unknown';
            $this->securityLogger->info('Invitation check refused.', ['event' => 'invitation_checked', 'result' => 'failure', 'reason' => $reason, 'userId' => $userId]);

            throw new Rejected(Rejection::LinkInvalid);
        }
    }
}
