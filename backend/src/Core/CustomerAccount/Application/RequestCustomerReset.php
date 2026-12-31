<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Application;

use App\Core\Customers\Application\Person\ConfirmedMailbox;
use App\Core\Identity\Application\Area\PasswordResetLinks;
use App\Core\Shared\Application\AntiSpam\ClientKey;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Domain\EmailAddress;
use App\Core\Shared\Domain\InvalidEmailAddress;
use Psr\Log\LoggerInterface;
use Symfony\Component\Messenger\Exception\ExceptionInterface;
use Symfony\Component\Messenger\MessageBusInterface;
use Symfony\Component\Uid\Uuid;

/**
 * "Forgot password" of the customer area (plan 31, L-FORGOT, R-31-46, R-31-55, R-31-56). The visitor gets the same
 * empty 202 for every address, and the request does the same work for every address: the windows, one lookup and one
 * message for the worker. Whether there is an account, in which state, and whether a mail goes out is decided by the
 * worker (`SendCustomerReset`) after the answer, so neither the inserts for link and mail nor their time can tell an
 * address with an account from one without.
 *
 * Input that is no address is looked up as well, under a stand-in. Whoever that finds has not asked: the message names
 * no account then.
 */
final readonly class RequestCustomerReset
{
    /** The member of the form that holds the address. */
    public const string ADDRESS = ConfirmedMailbox::ADDRESS;

    private const string NO_ADDRESS = 'no-account@invalid.invalid';

    public function __construct(
        private CustomerAccounts $accounts,
        private PasswordResetLinks $links,
        private ClientKey $keys,
        private Clock $clock,
        private MessageBusInterface $bus,
        private LoggerInterface $securityLogger,
    ) {
    }

    /** @throws Rejected 429 or 503 of the windows, before the address is looked up; 503 when the queue store is down */
    public function __invoke(string $client, mixed $email): void
    {
        $asked = \is_string($email) ? $email : '';
        $noticeWindow = $this->links->admitRequest($client, $asked);
        $address = $this->address($asked);
        $found = $this->accounts->standingOf($address ?? self::NO_ADDRESS)?->accountId;
        $accountId = null === $address ? null : $found;

        try {
            $this->bus->dispatch(new CustomerResetRequested(Uuid::v7()->toRfc4122(), $accountId ?? CustomerResetRequested::NO_ACCOUNT, $this->keys->emailKey($address ?? self::NO_ADDRESS), $this->clock->now()->getTimestamp(), $noticeWindow));
        } catch (ExceptionInterface $failure) {
            throw new Rejected(Rejection::StoreUnavailable, previous: $failure);
        }
        $this->securityLogger->info('Customer password reset asked for.', ['event' => 'customer_password_forgot', 'result' => 'accepted']);
    }

    /** The normalized address; null for input that is none. */
    private function address(string $asked): ?string
    {
        try {
            return EmailAddress::fromString($asked)->value;
        } catch (InvalidEmailAddress) {
            return null;
        }
    }
}
