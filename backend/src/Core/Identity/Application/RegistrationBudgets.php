<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

use App\Core\Shared\Application\AntiSpam\BudgetWindow;
use App\Core\Shared\Application\AntiSpam\ClientKey;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\RateLimiter\Storage\StorageInterface;

/** Fail closed; keys are HMACs, and every address spends the same request windows. */
final readonly class RegistrationBudgets
{
    /** This address got a mail in the last 15 minutes. */
    public const string COOLDOWN = 'cooldown';

    /** The whole site has sent its 50 registration mails of this hour. */
    public const string SITE_ALLOWANCE = 'site_allowance';

    public function __construct(private StorageInterface $storage, private LockFactory $locks, private ClientKey $keys, private Clock $clock)
    {
    }

    public function admit(string $client, string $email): void
    {
        $this->reserve('client-' . $this->keys->hash($client), 5, 3600);
        $this->reserve('email-' . $this->keys->emailKey($email), 3, 3600);
    }

    /** A cooldown is silent: repeated registration has the identical accepted response. The allowance of the whole site refuses with 429. */
    public function mail(string $email): bool
    {
        return $this->reserve('mail-' . $this->keys->emailKey($email), 1, 900, false) && $this->reserve('mails', 50, 3600);
    }

    /**
     * The same two windows, both silent (plan 31, R-31-46, L-REG).
     *
     * @return self::COOLDOWN|self::SITE_ALLOWANCE|null which of them is spent; null when the mail may go out
     */
    public function mailRefusal(string $email): ?string
    {
        if (!$this->reserve('mail-' . $this->keys->emailKey($email), 1, 900, false)) {
            return self::COOLDOWN;
        }

        return $this->reserve('mails', 50, 3600, false) ? null : self::SITE_ALLOWANCE;
    }

    /**
     * The mail to the new address of an account has windows of its own, of the same size: a change of address and a
     * registration for the same address never use up each other's mail (issue 2832).
     */
    public function changeMail(string $email): bool
    {
        if (!$this->reserve('mail-' . $this->keys->emailKey($email), 1, 900, false, 'email_change_')) {
            return false;
        }

        return $this->reserve('mails', 50, 3600, prefix: 'email_change_');
    }

    /**
     * The notice to the holder of an address somebody else asked for: one a day per address, silently, so a person
     * who keeps asking cannot fill the holder's inbox.
     */
    public function holderNotice(string $email): bool
    {
        return $this->reserve('notice-' . $this->keys->emailKey($email), 1, 86400, false);
    }

    private function reserve(string $key, int $limit, int $interval, bool $reject = true, string $prefix = 'register_'): bool
    {
        $id = $prefix . $key;

        try {
            $lock = $this->locks->createLock($id);
            $lock->acquire(true);

            try {
                $stored = $this->storage->fetch($id);
                $window = $stored instanceof BudgetWindow ? $stored : new BudgetWindow($id);
                $wait = $window->reserve($this->clock->now()->getTimestamp(), $limit, $interval);
                $this->storage->save($window);
            } finally {
                $lock->release();
            }
        } catch (\Throwable) {
            throw new Rejected(Rejection::StoreUnavailable);
        }

        if ($wait > 0 && $reject) {
            throw new Rejected(Rejection::RateLimited, $wait);
        }

        return 0 === $wait;
    }
}
