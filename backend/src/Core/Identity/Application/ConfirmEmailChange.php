<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

use App\Core\Identity\Domain\Invitation;
use App\Core\Identity\Domain\LinkPurpose;
use App\Core\Identity\Domain\User;
use App\Core\Mail\Application\ForgetMailRecords;
use App\Core\Shared\Application\AntiSpam\ClientKey;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Domain\EmailAddress;
use Psr\Log\LoggerInterface;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Uid\Uuid;

/** The target address lock also serializes registration; the account lock serializes every access change. */
final readonly class ConfirmEmailChange
{
    public function __construct(
        private \App\Core\Shared\Application\CustomerIdentityClaims $directory,
        private Invitations $links,
        private Users $users,
        private LinkTokens $tokens,
        private LinkRedemptionBudget $budget,
        private LinkRedemptionBudget $checks,
        private Clock $clock,
        private ClientKey $keys,
        private LockFactory $locks,
        private MailAdmission $admission,
        private StaffMails $mails,
        private ForgetMailRecords $mailRecords,
        private SaveAccessChange $accessChanges,
        private PermissionCatalog $permissions,
        private LoggerInterface $securityLogger,
    ) {
    }

    /**
     * @param ?string $sessionUserId the account of the session that confirms, null for a browser that is not signed in
     * @param ?string $deviceId      the device of that session; it may go on when the link is for the same account
     */
    public function __invoke(string $client, #[\SensitiveParameter] mixed $token, string $entry, ?string $sessionUserId = null, ?string $deviceId = null): AccessChange
    {
        $this->budget->admit(LinkPurpose::EmailChange, $client, $entry);
        $hash = $this->tokens->hashOf(LinkPurpose::EmailChange, $token);
        $link = $this->valid($hash, $entry);
        $address = $link->newEmail ?? throw new \LogicException('A checked change needs an address.');
        $claim = $this->locks->createLock('customer-email-' . $this->keys->emailKey($address));
        $claim->acquire(true);
        $addressLock = $this->locks->createLock('register-' . $this->keys->emailKey($address));
        $addressLock->acquire(true);
        $accountLock = $this->locks->createLock(AcceptInvitation::lockKey($link->userId));

        try {
            $accountLock->acquire(true);

            try {
                $current = $this->valid($hash, $entry);
                $user = $this->users->byId($current->userId) ?? throw new Rejected(Rejection::LinkInvalid);

                if (\in_array(\App\Core\Identity\Domain\Profile::Customer, $user->profiles(), true) && $this->directory->claimed($address)) {
                    throw new Rejected(Rejection::LinkInvalid);
                }
                $now = $this->clock->now();
                $mail = $this->mails->to($user, 'account-email-changed', Uuid::v7()->toRfc4122(), [
                    'date' => $this->mails->accountDate($now),
                ]);
                $current->accept($user, $now, LinkPurpose::EmailChange);
                $from = $user->securityVersion();
                $kept = false;
                $noticed = $this->admission->within(function () use ($current, $user, $mail, $address, $sessionUserId, $deviceId, $from, &$kept): bool {
                    $this->links->save($current);
                    $former = $user->email()->value;
                    $user->changeEmail(EmailAddress::fromString($address));
                    $kept = $this->accessChanges->saveKeeping($user, $sessionUserId === $user->id ? $deviceId : null, $from);
                    // Nothing connects this person with the former address from here on, so a block of it stays without naming it
                    // (#2827), unless somebody else has the address (#2848).
                    $this->mailRecords->forgetAddressesWithoutReason([$former]);

                    if ($this->admission->fits([$mail])) {
                        $this->admission->dispatch([$mail]);

                        return true;
                    }

                    return false;
                });
            } catch (EmailAlreadyInUse) {
                // A staff invitation may claim the address without taking the registration lock.
                throw new Rejected(Rejection::LinkInvalid);
            } finally {
                $accountLock->release();
            }
        } finally {
            $addressLock->release();
            $claim->release();
        }
        $this->securityLogger->info('Account address changed.', ['event' => 'email_changed', 'userId' => $user->id]);

        if (!$noticed) {
            $this->securityLogger->warning('Address change notice not queued: the mail queue is full.', [
                'event'  => 'email_changed_notice',
                'result' => 'queue_full',
                'userId' => $user->id,
            ]);
        }

        return new AccessChange(Account::of($user, $this->permissions), $kept);
    }

    /** A successful read exposes the target only to the bearer; a refusal never carries it. */
    public function check(string $client, #[\SensitiveParameter] mixed $token, string $entry): string
    {
        $this->checks->admit(LinkPurpose::EmailChange, $client, $entry);
        $link = $this->valid($this->tokens->hashOf(LinkPurpose::EmailChange, $token), $entry);

        return $link->newEmail ?? throw new \LogicException('A checked change needs an address.');
    }

    private function valid(?string $hash, string $entry): Invitation
    {
        $link = null === $hash ? null : $this->links->byTokenHash($hash);

        if (!$link instanceof Invitation || $link->entry !== $entry || null === $link->newEmail) {
            throw new Rejected(Rejection::LinkInvalid);
        }
        $user = $this->users->byId($link->userId);
        $canChange = $user instanceof User && \in_array('me.email', $this->permissions->actionsFor(...$user->profiles()), true);

        if (!$canChange) {
            throw new Rejected(Rejection::LinkInvalid);
        }
        $reason = $link->refusal($user, $this->clock->now(), LinkPurpose::EmailChange);
        $taken = $this->users->byEmail(EmailAddress::fromString($link->newEmail));

        if (null !== $reason || $taken instanceof User) {
            throw new Rejected(Rejection::LinkInvalid);
        }

        return $link;
    }
}
