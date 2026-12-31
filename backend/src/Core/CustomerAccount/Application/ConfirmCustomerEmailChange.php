<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Application;

use App\Core\Customers\Application\Person\OwnProfile;
use App\Core\Identity\Application\Area\AccountMails;
use App\Core\Identity\Application\Area\AreaLink;
use App\Core\Identity\Application\Area\EmailChangeLinks;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Psr\Log\LoggerInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Uid\Uuid;

/**
 * Check and redemption of an e-mail change link of the customer area (plan 31, R-31-35, R-31-37 to R-31-39).
 *
 * A link counts only while its row of this area is unused, not replaced and not expired, its account is active at the
 * security version the link was issued for, and no other person holds the target. Everything else gets the neutral
 * 410 without a side effect. The check reads; the redemption uses the link once under the address lock and the
 * customer lock: the address moves and is proven, what staff shared is withdrawn (R-31-74), the security version
 * rises and every device and other open link of the account ends, in one transaction. The notice goes to the old
 * address and never names the new one.
 *
 * A link counts only for the account that asked for it, in a session of that account (R-31-39): somebody else could
 * have asked for the address of a person who expects a mail of this site, and one click in the wrong mail must not
 * hand that address over. A live link in the session of another account answers `sign_in_required` and stays live.
 * The caller names the device of its session: when that is a live device of the account it moves to the new version
 * in the same transaction, and the answer says so, with the version this write produced; the account is not read
 * again after the lock.
 */
final readonly class ConfirmCustomerEmailChange
{
    public const string NOTICE = 'account-email-changed';

    public function __construct(
        private CustomerAccounts $accounts,
        private OwnProfile $profile,
        private EmailChangeLinks $links,
        private EmailChangeLinkRule $rule,
        private EndCustomerAccess $access,
        private AccountMails $mails,
        private Clock $clock,
        #[Autowire(service: 'app.limiter_lock_factory')]
        private LockFactory $locks,
        private LoggerInterface $securityLogger,
    ) {
    }

    /**
     * @param string  $accountId the account of the caller's session
     * @param ?string $deviceId  the device of that session
     *
     * @throws Rejected 410 `link_invalid`, 401 `sign_in_required` for a live link of another account, 429 or 503 of the
     *                  redemption window
     */
    public function __invoke(string $client, #[\SensitiveParameter] mixed $token, string $accountId, ?string $deviceId = null): AccountChange
    {
        $this->links->admitRedemption($client);
        [, $found, $address] = $this->live($token, $accountId);
        $addressLock = $this->locks->createLock($this->profile->addressLockKey($address));
        $addressLock->acquire(true);
        $customerLock = $this->locks->createLock(CustomerSignIn::lockKey($found->account->customerId));

        try {
            $customerLock->acquire(true);

            try {
                [$link, $holder] = $this->live($token, $accountId);

                if (!$holder->account->belongsTo($found->account->customerId)) {
                    // The person moved to another customer before the lock (R-31-122).
                    throw new Rejected(Rejection::LinkInvalid);
                }
                [$change, $noticed] = $this->change($link, $holder, $address, $deviceId);
            } catch (Rejected $refused) {
                // `customer_exists`: the unique index refused the address although the lock was held. The transaction
                // is gone and nothing changed; the answer stays the neutral one.
                throw Rejection::CustomerExists === $refused->reason ? new Rejected(Rejection::LinkInvalid) : $refused;
            } finally {
                $customerLock->release();
            }
        } finally {
            $addressLock->release();
        }
        $accountId = $found->account->id;
        $this->securityLogger->info('Customer address changed.', ['event' => 'customer_email_changed', 'result' => 'success', 'accountId' => $accountId]);

        if (!$noticed) {
            $this->securityLogger->warning('Address change notice not queued: the mail queue is full.', ['event' => 'customer_email_changed_notice', 'result' => 'queue_full', 'accountId' => $accountId]);
        }

        return $change;
    }

    /**
     * The target address, for the account that asked for the link only. Nothing is used up.
     *
     * @param string $accountId the account of the caller's session
     *
     * @throws Rejected 410 `link_invalid`, 401 `sign_in_required` for a live link of another account, 429 or 503 of the
     *                  check window
     */
    public function check(string $client, #[\SensitiveParameter] mixed $token, string $accountId): string
    {
        $this->links->admitCheck($client);

        return $this->live($token, $accountId)[2];
    }

    /** @return array{AccountChange, bool} the change, and whether the notice was queued */
    private function change(AreaLink $link, CustomerCredentials $holder, string $address, ?string $deviceId): array
    {
        $now = $this->clock->now();
        $account = $holder->account;
        // To the address the account had until now, without the new one.
        $mail = $this->mails->to($account->id, $holder->email, $account->displayName, $holder->locale, self::NOTICE, Uuid::v7()->toRfc4122(), [
            'date' => $this->mails->date($now),
        ]);

        return $this->mails->within(function () use ($link, $account, $address, $now, $mail, $deviceId): array {
            $version = $this->links->consume($link, $now) && $this->profile->moveTo($account->personId, $address)
                ? $this->accounts->raiseVersion($account->id, $link->securityVersion) : null;

            if (null === $version) {
                // Thrown inside the transaction, so a used link or a moved address is rolled back with it.
                throw new Rejected(Rejection::LinkInvalid);
            }
            $change = new AccountChange($account->at($version), $this->access->endAccountKeeping($account->id, $deviceId, $link->securityVersion, $version));

            if (!$this->mails->fits($mail)) {
                return [$change, false];
            }
            $this->mails->dispatch($mail);

            return [$change, true];
        });
    }

    /**
     * @return array{AreaLink, CustomerCredentials, string} the link, its account and the target address
     *
     * @throws Rejected 410 for a link that does not count, 401 for one that counts for another account than the caller's
     */
    private function live(#[\SensitiveParameter] mixed $token, string $accountId): array
    {
        $now = $this->clock->now();
        $link = $this->links->find($token, $now);
        // One rule for the check, the confirmation and the guard of the waiting mail.
        [$reason, $holder] = $link instanceof AreaLink ? $this->rule->judge($link, $now) : ['ended', null];
        $address = $link?->newEmail;

        if (!$link instanceof AreaLink || null !== $reason || !$holder instanceof CustomerCredentials || null === $address) {
            throw new Rejected(Rejection::LinkInvalid);
        }

        if ($accountId !== $holder->account->id) {
            throw new Rejected(Rejection::SignInRequired);
        }

        return [$link, $holder, $address];
    }
}
