<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

use App\Core\Identity\Domain\LinkPurpose;
use App\Core\Identity\Domain\PasswordResetRequest;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Psr\Log\LoggerInterface;

/**
 * Tells the page behind a reset link whether the link can still set a password, so a dead link shows "invalid or
 * expired" before anything is typed (twin of `CheckInvitation`, R-32-11). Read-only: nothing is consumed or written. It
 * takes a unit of the check budget (not the redemption budget, R-95-35a2), looks the token up by its keyed hash and applies the
 * rules of `ResetPassword`; every refusal is the same 410 `link_invalid`, so the answer says no more than the reset does.
 */
final readonly class CheckPasswordReset
{
    public function __construct(
        private PasswordResetRequests $requests,
        private Users $users,
        private LinkTokens $tokens,
        private LinkRedemptionBudget $budget,
        private Clock $clock,
        private LoggerInterface $securityLogger,
    ) {
    }

    /** @throws Rejected 410 `link_invalid`, 429, 503 */
    public function __invoke(string $client, #[\SensitiveParameter] mixed $token, string $entry = 'admin'): void
    {
        $this->budget->admit(LinkPurpose::Reset, $client, $entry);
        $hash = $this->tokens->hashOf(LinkPurpose::Reset, $token);
        $request = null === $hash ? null : $this->requests->byTokenHash($hash);
        $reason = $request instanceof PasswordResetRequest ? $request->refusal($this->users->byId($request->userId), $this->clock->now()) : 'unknown';

        if (null !== $reason || $request?->entry !== $entry) {
            $userId = $request instanceof PasswordResetRequest ? $request->userId : 'unknown';
            $this->securityLogger->info('Password reset check refused.', ['event' => 'password_reset_checked', 'result' => 'failure', 'reason' => $reason, 'userId' => $userId]);

            throw new Rejected(Rejection::LinkInvalid);
        }
    }
}
