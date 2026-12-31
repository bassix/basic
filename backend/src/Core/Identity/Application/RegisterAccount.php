<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

use App\Core\Identity\Domain\Invitation;

use App\Core\Identity\Domain\LinkPurpose;

use App\Core\Identity\Domain\Profile;
use App\Core\Identity\Domain\User;
use App\Core\Identity\Domain\UserStatus;
use App\Core\Shared\Application\AccountRoutes;
use App\Core\Shared\Application\AntiSpam\ClientKey;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\FieldSealer;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Domain\EmailAddress;
use App\Core\Shared\Domain\InvalidEmailAddress;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Uid\Uuid;

/** Registration never hashes a password and never creates a session. Account and intent commit together. */
final readonly class RegisterAccount
{
    public const array MAILS = ['account-confirm', 'account-exists', 'account-exists-staff', 'account-closed'];

    public function __construct(
        private \App\Core\Shared\Application\CustomerIdentityClaims $directory,
        private RegistrationPolicy $policy,
        private RegistrationBudgets $budgets,
        private Users $users,
        private Invitations $links,
        private LinkTokens $tokens,
        private PermissionCatalog $permissions,
        private StaffMails $mails,
        private MailAdmission $admission,
        private FieldSealer $sealer,
        private ClientKey $keys,
        private Clock $clock,
        private LockFactory $locks,
        private string $publicBaseUrl,
    ) {
    }

    /** @param array<array-key, mixed> $body */
    public function __invoke(string $client, array $body): void
    {
        $this->policy->requireOpen();
        [$email, $name, $locale] = $this->validate($body);
        $this->budgets->admit($client, $email->value);
        $started = hrtime(true);
        // Serialize new-address creation as well as existing-account work. Never lock on a plaintext address.
        $claim = $this->locks->createLock('customer-email-' . $this->keys->emailKey($email->value));
        $claim->acquire(true);
        $addressLock = $this->locks->createLock('register-' . $this->keys->emailKey($email->value));
        $addressLock->acquire(true);

        try {
            $found = $this->users->byEmail($email);

            $claimed = !$found instanceof User && $this->directory->claimed($email->value);
            $id = $found->id ?? Uuid::v7()->toRfc4122();
            $accountLock = $this->locks->createLock(AcceptInvitation::lockKey($id));
            $accountLock->acquire(true);

            try {
                $user = $this->users->byId($id);
                $now = $this->clock->now();
                $new = !$user instanceof User;
                $user ??= User::registered($id, $email, $name, $locale, $now);
                $resume = $user->registrationCanResume();
                $customer = \in_array(Profile::Customer, $user->profiles(), true);
                $occasion = match (true) {
                    !$customer                                                                              => 'account-exists-staff',
                    $resume || ($user->wasRegistered() && UserStatus::Pending === $user->status())          => 'account-confirm',
                    \in_array($user->status(), [UserStatus::Trash, UserStatus::Deactivated], true)          => 'account-closed',
                    \in_array('account.access', $this->permissions->actionsFor(...$user->profiles()), true) => 'account-exists',
                    default                                                                                 => 'account-exists-staff',
                };

                if (!$this->budgets->mail($email->value)) {
                    return;
                }
                $token = $this->tokens->issue(LinkPurpose::Confirm, $now);
                $record = Uuid::v7()->toRfc4122();
                $task = 'account-confirm' === $occasion ? 'confirm' : 'sign-in';
                $path = AccountRoutes::path($user->locale(), $task);
                $link = rtrim($this->publicBaseUrl, '/') . $path;

                if ('account-confirm' === $occasion) {
                    $link .= '?token=' . $token->raw;
                }
                $fields = \in_array($occasion, ['account-exists-staff', 'account-closed'], true) ? [] : [
                    'link'      => $this->sealer->seal($link),
                    'expiresAt' => $this->mails->date($token->expiresAt, $user->locale()),
                ];
                $mail = $this->mails->to($user, $occasion, $record, $fields);
                $this->admission->within(function () use ($user, $new, $resume, $occasion, $token, $record, $now, $mail, $claimed): void {
                    // Spend the same budgets and check the queue before suppressing a claimed address.
                    if (!$this->admission->fits([$mail]) || $claimed) {
                        return;
                    }

                    if ($resume) {
                        $user->resumeRegistration($now);
                    }

                    if ('account-confirm' === $occasion) {
                        foreach ($this->links->openFor($user->id) as $old) {
                            $old->revoke($now);
                            $this->links->save($old);
                        }
                        $this->links->add(Invitation::issue($record, $user, $token->hash, $token->expiresAt, null, $now, LinkPurpose::Confirm));
                    }

                    if ($new) {
                        $this->users->add($user);
                    } elseif ($resume) {
                        $this->users->save($user);
                    }
                    $this->admission->dispatch([$mail], $user->id);
                });
            } finally {
                $accountLock->release();
            }
        } finally {
            $addressLock->release();
            $claim->release();

            // Cover the time spent persisting a new registration without holding any locks.
            $remaining = 100_000_000 - (hrtime(true) - $started);

            if ($remaining > 0) {
                usleep((int) ceil($remaining / 1000));
            }
        }
    }

    /** @param array<array-key, mixed> $body
     * @return array{EmailAddress, ?string, string} */
    private function validate(array $body): array
    {
        $violations = [];
        $email = null;

        try {
            $email = EmailAddress::fromString(\is_string($body['email'] ?? null) ? $body['email'] : '');
        } catch (InvalidEmailAddress) {
            $violations[] = ['field' => 'email', 'code' => 'invalid'];
        }
        $name = $body['name'] ?? null;

        try {
            if (null !== $name && !\is_string($name)) {
                throw new \InvalidArgumentException();
            }
            $name = User::displayNameFrom($name);
        } catch (\InvalidArgumentException) {
            $name = null;
            $violations[] = ['field' => 'name', 'code' => 'invalid'];
        }
        $locale = $body['locale'] ?? null;

        if (!\is_string($locale) || !\in_array($locale, User::LOCALES, true)) {
            $violations[] = ['field' => 'locale', 'code' => 'invalid'];
        }

        if ([] !== $violations || !$email instanceof EmailAddress || !\is_string($locale)) {
            throw new Rejected(Rejection::Validation, violations: $violations);
        }

        return [$email, $name, $locale];
    }
}
