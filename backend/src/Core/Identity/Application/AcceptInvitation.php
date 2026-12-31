<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

use App\Core\Identity\Domain\Invitation;
use App\Core\Identity\Domain\LinkPurpose;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\Transaction;
use Psr\Log\LoggerInterface;
use Symfony\Component\Lock\LockFactory;

/**
 * An invited staff member sets the own password once (R-32-31 steps 6 and 7, R-95-35): after the redemption budget the
 * token must belong to an open invitation of a `pending` account with an unchanged security version; then the password
 * passes the policy (a refusal or an outage of the leaked-password check consumes nothing) and is hashed. Under the
 * account lock `user-<id>`, which revocation, reissue, profile change and deactivation take as well, invitation and
 * account are read again and checked once more; then one transaction accepts the invitation and makes the account
 * `active` with the hash. Every refusal of the link is the same 410 `link_invalid`. No session is created.
 */
final readonly class AcceptInvitation
{
    public function __construct(
        private Invitations $invitations,
        private Users $users,
        private LinkTokens $tokens,
        private LinkRedemptionBudget $budget,
        private PasswordPolicy $policy,
        private PasswordHasher $hasher,
        private Transaction $transaction,
        private Clock $clock,
        private LockFactory $locks,
        private LoggerInterface $securityLogger,
        private SaveAccessChange $accessChanges,
        private CustomerInvitationPolicy $customerPolicy,
    ) {
    }

    /** @param (\Closure(): void)|null $authorize
     * @throws Rejected 410 `link_invalid`, 422 `validation` or `password_check_unavailable`, 429, 503 */
    public function __invoke(
        string $client,
        #[\SensitiveParameter]
        mixed $token,
        #[\SensitiveParameter]
        mixed $password,
        LinkPurpose $purpose = LinkPurpose::Invite,
        ?\Closure $authorize = null
    ): void {
        $authorize?->__invoke();
        $this->budget->admit($purpose, $client);
        $hash = $this->tokens->hashOf($purpose, $token);
        $invitation = $this->check($hash, $purpose);
        $passwordHash = $this->hasher->hash(($this->policy)('password', $password));

        $lock = $this->locks->createLock(self::lockKey($invitation->userId));
        $lock->acquire(true);

        try {
            // Every change of the account's state holds this lock, so the stored rows cannot move between this re-check and
            // the write; reading before the transaction keeps it write-only (SQLite cannot upgrade a read transaction
            // while another process writes).
            $authorize?->__invoke();
            $current = $this->check($hash, $purpose);
            $user = $this->users->byId($current->userId) ?? throw new \LogicException('The checked account vanished.');

            if (!$this->tokens->matches($purpose, $token, $current->tokenHash)) {
                throw $this->refused('unknown', $current->userId);
            }
            $current->accept($user, $this->clock->now(), $purpose);
            $user->activate($passwordHash);
            $this->transaction->run(function () use ($current, $user): void {
                $this->invitations->save($current);
                $this->accessChanges->save($user);
            });
        } finally {
            $lock->release();
        }
        $this->securityLogger->info(
            'Invitation accepted.',
            [
                'event'        => LinkPurpose::Confirm === $purpose ? 'registration_confirmed' : 'invitation_accepted',
                'result'       => 'success',
                'userId'       => $invitation->userId,
                'invitationId' => $invitation->id,
            ]
        );
    }

    /** The lock every change of an account's state takes (R-32-31 step 7). */
    public static function lockKey(string $userId): string
    {
        return 'user-' . $userId;
    }

    private function check(?string $hash, LinkPurpose $purpose): Invitation
    {
        $invitation = null === $hash ? null : $this->invitations->byTokenHash($hash);

        if (!$invitation instanceof Invitation) {
            throw $this->refused('unknown', null);
        }
        $user = $this->users->byId($invitation->userId);
        $reason = $this->customerPolicy->allows($user, $purpose)
            ? $invitation->refusal($user, $this->clock->now(), $purpose) : 'registration_closed';

        return null === $reason ? $invitation : throw $this->refused($reason, $invitation->userId);
    }

    private function refused(string $reason, ?string $userId): Rejected
    {
        $this->securityLogger->info('Invitation acceptance refused.', ['event' => 'invitation_accepted', 'result' => 'failure', 'reason' => $reason, 'userId' => $userId ?? 'unknown']);

        return new Rejected(Rejection::LinkInvalid);
    }
}
