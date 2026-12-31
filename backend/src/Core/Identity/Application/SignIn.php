<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

use App\Core\Identity\Domain\InvalidPassword;
use App\Core\Identity\Domain\PlainPassword;
use App\Core\Identity\Domain\User;
use App\Core\Identity\Domain\UserStatus;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Domain\EmailAddress;
use App\Core\Shared\Domain\InvalidEmailAddress;
use Symfony\Component\Lock\LockFactory;

/**
 * Checks the credentials of a sign-in (R-32-10). Lengths first: an address over 254 or a password outside 8 to 128
 * characters is refused before any lookup or hashing. Then exactly one Argon2id verification for every address, known or
 * not, so no account has a faster path (R-95-15); only an `active` account with a matching password gets through, and
 * its last sign-in is recorded for the user list (R-32-34).
 */
final readonly class SignIn
{
    public function __construct(
        private Users $users,
        private PasswordHasher $hasher,
        private PermissionCatalog $catalog,
        private Clock $clock,
        private LockFactory $locks,
    ) {
    }

    /** @throws SignInFailed */
    public function __invoke(string $email, #[\SensitiveParameter] string $password, string $action = 'admin.access'): Account
    {
        try {
            $address = EmailAddress::fromString($email);
            $plain = PlainPassword::fromString($password);
        } catch (InvalidEmailAddress|InvalidPassword) {
            throw new SignInFailed('invalid_input');
        }

        $user = $this->users->byEmail($address);

        if (!$user instanceof User) {
            $this->hasher->verify(null, $plain);

            throw new SignInFailed('unknown');
        }
        $lock = $this->locks->createLock(AcceptInvitation::lockKey($user->id));
        $lock->acquire(true);

        try {
            $current = $this->users->byId($user->id);
            $matches = $this->hasher->verify($current?->passwordHash(), $plain);

            if (!$current instanceof User || $current->email()->value !== $address->value) {
                throw new SignInFailed('unknown');
            }

            return $this->admit($current, $matches, $action);
        } finally {
            $lock->release();
        }
    }

    private function admit(User $user, bool $matches, string $action): Account
    {
        if (UserStatus::Active !== $user->status()) {
            throw new SignInFailed('inactive', $user->id);
        }

        $account = Account::of($user, $this->catalog);

        if (!$account->allowsEntry($action)) {
            throw new SignInFailed('entry_denied', $user->id);
        }

        if (!$matches) {
            throw new SignInFailed('wrong_password', $user->id);
        }

        $user->signedIn($this->clock->now());
        $this->users->save($user);

        return $account;
    }
}
