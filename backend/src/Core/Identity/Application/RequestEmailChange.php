<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

use App\Core\Identity\Domain\Invitation;
use App\Core\Identity\Domain\LinkPurpose;
use App\Core\Identity\Domain\User;
use App\Core\Identity\Domain\UserStatus;
use App\Core\Shared\Application\AccountRoutes;
use App\Core\Shared\Application\AntiSpam\ClientKey;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\FieldSealer;
use App\Core\Shared\Application\MailConfiguration;
use App\Core\Shared\Application\NotificationRequest;
use App\Core\Shared\Domain\EmailAddress;
use App\Core\Shared\Domain\InvalidEmailAddress;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Uid\Uuid;

/**
 * No pending address enters /me. Free and occupied addresses spend the same windows and answer identically.
 *
 * A second request for the same address, while the waiting time of its mail runs, stores nothing: the link that was
 * mailed stays the only one and goes on working (issue 2823). A request for another address replaces the record at
 * once. A record that sent no link keeps no address; it stores a keyed digest of the one that was asked for, so both
 * kinds of record answer a repeated request alike.
 */
final readonly class RequestEmailChange
{
    public function __construct(
        private \App\Core\Shared\Application\CustomerIdentityClaims $directory,
        private Users $users,
        private Invitations $links,
        private LinkTokens $tokens,
        private VerifyAccountPassword $verify,
        private LinkRedemptionBudget $changes,
        private RegistrationBudgets $cooldown,
        private StaffMails $mails,
        private MailAdmission $admission,
        private FieldSealer $sealer,
        private ClientKey $keys,
        private Clock $clock,
        private LockFactory $locks,
        private string $publicBaseUrl,
        private LiveOwnAccount $accounts,
    ) {
    }

    public function __invoke(
        string $userId,
        mixed $newEmail,
        #[\SensitiveParameter]
        mixed $password,
        string $client,
        string $entry,
        ?string $requestedEntry = null,
        ?int $version = null,
    ): void {
        $email = $this->address($newEmail);
        $addressLock = $this->locks->createLock('register-' . $this->keys->emailKey($email->value));
        $addressLock->acquire(true);
        $accountLock = $this->locks->createLock(AcceptInvitation::lockKey($userId));

        try {
            $accountLock->acquire(true);

            try {
                $user = $this->accounts->get($userId, $entry, $version, $requestedEntry);

                if (!($this->verify)($user, $password, $client, $entry) || UserStatus::Active !== $user->status()) {
                    throw PasswordPolicy::violation('password', 'invalid');
                }

                if ($email->value === $user->email()->value) {
                    throw PasswordPolicy::violation('newEmail', 'own_address');
                }
                $this->changes->admit(LinkPurpose::EmailChange, $userId);
                $mailAllowed = $this->cooldown->changeMail($email->value);
                $now = $this->clock->now();

                if (!$mailAllowed && $this->standsFor($user, $email, $now)) {
                    return;
                }

                $claimed = \in_array(\App\Core\Identity\Domain\Profile::Customer, $user->profiles(), true) && $this->directory->claimed($email->value);
                $taken = $this->users->byEmail($email);
                $token = $this->tokens->issue(LinkPurpose::EmailChange, $now);
                $record = Uuid::v7()->toRfc4122();
                $entry = $requestedEntry ?? $entry;
                $path = 'admin' === $entry ? '/admin/email' : AccountRoutes::path($user->locale(), 'confirm-email');
                $url = rtrim($this->publicBaseUrl, '/') . $path . '?token=' . $token->raw;
                $mail = $taken instanceof User ? $this->notice($taken) : $this->mails->to($user, 'account-email-change', $record, [
                    'link'      => $this->sealer->seal($url),
                    'expiresAt' => $this->mails->accountDate($token->expiresAt),
                ], $email->value);
                $this->admission->within(function () use ($user, $email, $token, $record, $now, $entry, $mail, $mailAllowed, $taken, $claimed): void {
                    foreach ($this->links->openFor($user->id) as $old) {
                        if (LinkPurpose::EmailChange->value === $old->purpose) {
                            $old->revoke($now);
                            $this->links->save($old);
                        }
                    }

                    $canQueue = $mailAllowed && $this->admission->fits([$mail]) && !$claimed;

                    // A neutral, non-redeemable row has the same lifetime and revocation as a real link.
                    $target = $canQueue && !$taken instanceof User ? $email : null;
                    $stored = $target instanceof EmailAddress ? $token->hash : $this->tokens->mark(LinkPurpose::EmailChange, $record, $email->value);
                    $this->links->add(Invitation::emailChange($record, $user, $target, $stored, $token->expiresAt, $now, $entry));

                    if (!$canQueue) {
                        return;
                    }
                    $this->admission->dispatch([$mail], $taken?->id);
                });
            } finally {
                $accountLock->release();
            }
        } finally {
            $addressLock->release();
        }
    }

    /** Whether the open request of the account, with or without a mailed link, is for this address already. */
    private function standsFor(User $user, EmailAddress $email, \DateTimeImmutable $now): bool
    {
        return array_any(
            $this->links->openFor($user->id),
            fn (Invitation $link): bool => LinkPurpose::EmailChange->value === $link->purpose
                && $link->securityVersion === $user->securityVersion()
                && $link->expiresAt > $now
                && ($email->value === $link->newEmail || hash_equals($link->tokenHash, $this->tokens->mark(LinkPurpose::EmailChange, $link->id, $email->value))),
        );
    }

    private function address(mixed $raw): EmailAddress
    {
        if (!\is_string($raw) || !MailConfiguration::isAddress($raw)) {
            throw PasswordPolicy::violation('newEmail', 'invalid');
        }

        try {
            return EmailAddress::fromString($raw);
        } catch (InvalidEmailAddress) {
            throw PasswordPolicy::violation('newEmail', 'invalid');
        }
    }

    private function notice(User $taken): NotificationRequest
    {
        $path = AccountRoutes::path($taken->locale(), 'sign-in');
        $link = $this->sealer->seal(rtrim($this->publicBaseUrl, '/') . $path);

        return $this->mails->to($taken, 'account-exists', Uuid::v7()->toRfc4122(), ['link' => $link]);
    }
}
