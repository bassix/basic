<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

use App\Core\Identity\Domain\User;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\SiteLanguages;
use Symfony\Component\Lock\LockFactory;

/**
 * `PATCH /api/me` (R-32-33): only `displayName` (string, or null/empty for none), `locale` (one of the seven
 * languages; for an account without the admin only one that the website offers) and `localeChosen` (true fixes the
 * admin language in the profile, false lets the admin follow the website again, left out keeps it: the language menu
 * of the header changes the language, never the choice). An optional
 * `version` from GET /api/me is compared under the account lock; stale details receive 409 without a write.
 * Any other member, such as `profiles`, `status`, `email` or `id`, refuses the whole request with 422
 * `invalid_request`; a bad value refuses it with 422 `validation`. Nothing is stored unless every member is valid, and
 * the security version stays as it is (R-32-30).
 */
final readonly class UpdateOwnAccount
{
    private const array FIELDS = ['displayName', 'locale', 'localeChosen', 'version'];

    public function __construct(
        private Users $users,
        private PermissionCatalog $catalog,
        private Clock $clock,
        private LockFactory $locks,
        private SiteLanguages $languages = new SiteLanguages(),
    ) {
    }

    /**
     * @param array<array-key, mixed> $changes
     *
     * @throws Rejected
     */
    public function __invoke(string $userId, array $changes): Account
    {
        $lock = $this->locks->createLock(AcceptInvitation::lockKey($userId));
        $lock->acquire(true);

        try {
            return $this->update($userId, $changes);
        } finally {
            $lock->release();
        }
    }

    /** @param array<array-key, mixed> $changes */
    private function update(string $userId, array $changes): Account
    {
        if ([] !== array_diff(array_keys($changes), self::FIELDS)) {
            throw new Rejected(Rejection::InvalidRequest);
        }
        $user = $this->users->byId($userId) ?? throw new \LogicException('The account of the session vanished.');
        $account = Account::of($user, $this->catalog);
        $version = $account->version();

        if (\array_key_exists('version', $changes) && $changes['version'] !== $version) {
            throw new Rejected(Rejection::VersionConflict);
        }
        $name = $changes['displayName'] ?? null;
        // An explicit null is a bad value, not an omitted member.
        $locale = \array_key_exists('locale', $changes) ? $changes['locale'] : $user->locale();
        $chosen = $changes['localeChosen'] ?? null;
        $violations = [];

        if (null !== $name && (!\is_string($name) || !$this->isDisplayName($name))) {
            $tooLong = \is_string($name) && mb_strlen(trim($name)) > User::DISPLAY_NAME_MAX_LENGTH;
            $violations[] = ['field' => 'displayName', 'code' => $tooLong ? 'too_long' : 'invalid'];
        }

        if (!\is_string($locale) || !\in_array($locale, User::LOCALES, true) || ($locale !== $user->locale() && !$this->offers($locale, $account))) {
            $violations[] = ['field' => 'locale', 'code' => 'invalid'];
        }

        if (\array_key_exists('localeChosen', $changes) && !\is_bool($chosen)) {
            $violations[] = ['field' => 'localeChosen', 'code' => 'invalid'];
        }

        if ([] !== $violations || (null !== $name && !\is_string($name)) || !\is_string($locale)) {
            throw new Rejected(Rejection::Validation, violations: $violations);
        }

        if (\array_key_exists('displayName', $changes)) {
            $user->rename($name);
        }
        $user->speak($locale);

        if (false === $chosen) {
            $user->followWebsiteLocale();
        } elseif (true === $chosen && !$user->localeChosen()) {
            $user->chooseLocale($locale, $this->clock->now());
        }
        $this->users->save($user);

        return Account::of($user, $this->catalog);
    }

    /** The admin speaks every known language; who only reads the website chooses one it offers (#3014). A stored one stays. */
    private function offers(string $locale, Account $account): bool
    {
        return $account->allowsEntry('admin.access') || $this->languages->allows($locale);
    }

    private function isDisplayName(string $name): bool
    {
        try {
            User::displayNameFrom($name);
        } catch (\InvalidArgumentException) {
            return false;
        }

        return true;
    }
}
