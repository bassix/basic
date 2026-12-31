<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Application;

use App\Core\Customers\Application\Person\OwnProfile;
use App\Core\Identity\Application\Area\AccountMails;
use App\Core\Identity\Application\Area\EmailChangeLinks;
use App\Core\Shared\Application\AccountRoutes;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\FieldSealer;
use App\Core\Shared\Application\MailConfiguration;
use App\Core\Shared\Application\NotificationRequest;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Uid\Uuid;

/**
 * A customer asks for a new e-mail address (plan 31, R-31-05, R-31-35, L-EMAIL). The current password is checked on
 * the sign-in windows of the account, then at most three requests an hour per account pass. A free address and one
 * that another person holds, also a colleague of the same customer, spend the same windows, do the same work and get the same answer: for a free address a
 * link of 48 hours goes to the new address, for a taken one a record without a target is stored. Nobody has proven
 * the new address yet, so its mail names nobody, and it has the mail window of a change of address, apart from the
 * one of a registration (issue 2832). The holder of a taken address who has an active account gets the neutral
 * notice of today, which names nobody, at most once a day per address; a holder without an account gets nothing,
 * because the notice says "you already have an account". A staff account with the same address plays no part
 * (R-31-03).
 *
 * A second request: for the same address while its mail window of a quarter of an hour is spent, the request of
 * before stands, so the one link that was mailed keeps working; nothing new is stored, the answer and the windows
 * spent are the same. For another address the new request replaces the one before at once, because the first address
 * can have been a slip. Both rules read the standing record only, never whether an address is taken.
 *
 * The link binds this area, the account, its security version and the target address by its row.
 *
 * Locks: the address lock of Customers first, then the customer lock, as staff writes take them.
 */
final readonly class RequestCustomerEmailChange
{
    public const string MAIL = 'account-email-change';

    public const string NOTICE = 'account-exists';

    public function __construct(
        private CustomerAccounts $accounts,
        private ConfirmCustomerPassword $confirm,
        private OwnProfile $profile,
        private EmailChangeLinks $links,
        private AccountMails $mails,
        private FieldSealer $sealer,
        private Clock $clock,
        #[Autowire(service: 'app.limiter_lock_factory')]
        private LockFactory $locks,
        #[Autowire(env: 'APP_PUBLIC_BASE_URL')]
        private string $publicBaseUrl,
    ) {
    }

    /** @throws Rejected 422 for the address or the password, 429 or 503 of the windows */
    public function __invoke(string $accountId, int $securityVersion, mixed $newEmail, #[\SensitiveParameter] mixed $password, string $client): void
    {
        $email = $this->address($newEmail);
        $account = $this->accounts->find($accountId) ?? throw ConfirmCustomerPassword::refused('password');
        $addressLock = $this->locks->createLock($this->profile->addressLockKey($email));
        $addressLock->acquire(true);
        $customerLock = $this->locks->createLock(CustomerSignIn::lockKey($account->customerId));

        try {
            $customerLock->acquire(true);

            try {
                $this->store($this->confirm->held($account->customerId, $accountId, $securityVersion, $password, $client), $email);
            } finally {
                $customerLock->release();
            }
        } finally {
            $addressLock->release();
        }
    }

    private function store(CustomerCredentials $holder, string $email): void
    {
        $account = $holder->account;

        if ($email === $holder->email) {
            throw new Rejected(Rejection::Validation, violations: [['field' => 'newEmail', 'code' => 'own_address']]);
        }
        $this->links->admitRequest($account->id);
        $mailAllowed = $this->links->mailAllowed($email);
        // Asked for every address, taken or free, so the two kinds spend the same windows and take the same time.
        $noticeAllowed = $mailAllowed && $this->links->noticeAllowed($email);
        $now = $this->clock->now();

        if (!$mailAllowed && $this->links->standsFor($account->id, $account->securityVersion, $email, $now)) {
            return;
        }
        $taken = $this->profile->heldByAnother($account->personId, $email);
        $other = $this->accounts->credentialsOf($email);
        $notice = $taken && $other instanceof CustomerCredentials && $other->account->active ? $this->notice($other) : null;
        $link = $this->links->issue($now);
        $url = rtrim($this->publicBaseUrl, '/') . AccountRoutes::path($holder->locale, 'confirm-email') . '?token=' . $link->raw;
        // The record id of the mail is the id of the link, so a replaced link also cancels its mail in the queue.
        // Nobody has proven the new address yet, so the mail names nobody (issue 2832).
        $mail = $this->mails->to($account->id, $email, null, $holder->locale, self::MAIL, $link->id, [
            'link'      => $this->sealer->seal($url),
            'expiresAt' => $this->mails->date($link->expiresAt),
        ]);
        $this->mails->within(function () use ($account, $email, $link, $now, $mail, $mailAllowed, $taken, $notice, $noticeAllowed, $other): void {
            $send = !$taken && $mailAllowed && $this->mails->fits($mail);
            // A record without a target cannot be redeemed; it lives, stands and is replaced like a real link.
            $this->links->store($link, $account->id, $email, $send, $account->securityVersion, $now);

            if ($send) {
                $this->mails->dispatch($mail);
            } elseif ($notice instanceof NotificationRequest && $noticeAllowed && $this->mails->fits($notice)) {
                $this->mails->dispatch($notice, $other?->account->id);
            }
        });
    }

    /** What the holder of the address is told: that somebody asked, and where to sign in. Nothing about who asked. */
    private function notice(CustomerCredentials $holder): NotificationRequest
    {
        $link = $this->sealer->seal(rtrim($this->publicBaseUrl, '/') . AccountRoutes::path($holder->locale, 'sign-in'));

        return $this->mails->to($holder->account->id, $holder->email, $holder->account->displayName, $holder->locale, self::NOTICE, Uuid::v7()->toRfc4122(), ['link' => $link]);
    }

    private function address(mixed $raw): string
    {
        $address = \is_string($raw) && MailConfiguration::isAddress($raw) ? $this->profile->typedAddress($raw) : null;

        return $address ?? throw new Rejected(Rejection::Validation, violations: [['field' => 'newEmail', 'code' => 'invalid']]);
    }
}
