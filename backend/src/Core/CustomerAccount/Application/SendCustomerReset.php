<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Application;

use App\Core\Customers\Application\Person\CustomerId;
use App\Core\Identity\Application\Area\AccountMails;
use App\Core\Identity\Application\Area\IssuedLink;
use App\Core\Identity\Application\Area\PasswordResetLinks;
use App\Core\Shared\Application\AccountRoutes;
use App\Core\Shared\Application\AntiSpam\ClientKey;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\FieldSealer;
use Psr\Log\LoggerInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\Messenger\Attribute\AsMessageHandler;

/**
 * The worker's half of "forgot password" (plan 31, R-31-35, R-31-46): for an active account of a customer outside the
 * trash it stores a link of 60 minutes, which ends the one before, and queues the mail, both in one transaction under
 * the customer's lock. Everybody else gets nothing: no account, invited, deactivated, trashed. Within 15 minutes of the
 * last link no second mail goes out. From the third request of a day on the system recipients get one notice a day.
 *
 * What counts is the state at this moment, not the one at the request: an account that was shut, closed or deleted
 * meanwhile, or that has another address now, gets nothing. Neither does a request that waited longer than its link would
 * have lived, for example behind a worker that stood still. A message that is delivered again finds its own link and
 * does nothing, however long the first delivery is ago.
 *
 * The mails pass the queue together or not at all; then the link from before stays valid. The link leads to the page of
 * today, which keeps its address when the switch points it at this area (#2515).
 */
#[AsMessageHandler]
final readonly class SendCustomerReset
{
    public const string MAIL = 'password-reset';

    public const string NOTICE = 'password-reset-requests';

    /** Seconds a request may wait: as long as its link would live. After that nobody expects the mail any more. */
    public const int MAX_AGE = 3600;

    public function __construct(
        private CustomerAccounts $accounts,
        private PasswordResetLinks $links,
        private AccountMails $mails,
        private ClientKey $keys,
        private RegistrationLocks $locks,
        private FieldSealer $sealer,
        private Clock $clock,
        private LoggerInterface $securityLogger,
        #[Autowire(env: 'APP_PUBLIC_BASE_URL')]
        private string $publicBaseUrl,
    ) {
    }

    public function __invoke(CustomerResetRequested $message): void
    {
        $customer = $this->accounts->find($message->accountId)?->customerId;
        $outcome = match (true) {
            !$customer instanceof CustomerId                                            => 'unknown',
            $this->clock->now()->getTimestamp() - $message->requestedAt > self::MAX_AGE => 'too_old',
            default                                                                     => $this->locks->customer($customer, fn (): string => $this->send($message, $customer)),
        };
        $this->securityLogger->info('Customer password reset handled.', ['event' => 'customer_password_forgot', 'result' => $outcome, 'accountId' => $customer instanceof CustomerId ? $message->accountId : 'unknown']);
    }

    private function send(CustomerResetRequested $message, CustomerId $customer): string
    {
        // Read under the lock: a deactivation, the trash or a move to another customer that came first is seen here.
        $holder = $this->accounts->credentialsById($message->accountId);

        if (!$holder instanceof CustomerCredentials || !$holder->account->active || !$holder->account->belongsTo($customer)) {
            return 'inactive';
        }

        if (!hash_equals($message->addressKey, $this->keys->emailKey($holder->email))) {
            return 'address_changed';
        }

        if ($this->links->known($message->requestId)) {
            return 'repeated';
        }
        $account = $holder->account;
        $now = $this->clock->now();
        $link = $this->links->coolingDown($account->id, $now) ? null : $this->links->issue($now, $message->requestId);
        $mails = [];

        if ($link instanceof IssuedLink) {
            $url = rtrim($this->publicBaseUrl, '/') . AccountRoutes::path($holder->locale, 'reset') . '?token=' . $link->raw;
            $mails[] = $this->mails->to($account->id, $holder->email, $account->displayName, $holder->locale, self::MAIL, $link->id, ['link' => $this->sealer->seal($url), 'expiresAt' => $this->mails->date($link->expiresAt)]);
        }

        if (null !== $message->noticeWindow) {
            // One notice per window: the record id repeats within it, so the mail queue takes it once.
            $notice = substr(hash('sha256', 'customer|' . $account->id . '|' . $message->noticeWindow), 0, 32);
            array_push($mails, ...$this->mails->toSystem(self::NOTICE, $notice, ['account' => $holder->email, 'customerOnly' => '1']));
        }

        if ([] === $mails) {
            return 'cooldown';
        }

        return $this->mails->within(function () use ($account, $link, $mails, $now): string {
            if (!$this->mails->fits(...$mails)) {
                return 'queue_full';
            }

            if ($link instanceof IssuedLink) {
                $this->links->store($link, $account->id, $account->securityVersion, $now);
            }

            foreach ($mails as $mail) {
                // Neither mail names the account it belongs to, so a private record ties it to the account for the erasure.
                $this->mails->dispatch($mail, $account->id);
            }

            return $link instanceof IssuedLink ? 'mailed' : 'cooldown';
        });
    }
}
