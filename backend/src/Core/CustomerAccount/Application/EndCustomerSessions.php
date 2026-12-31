<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Application;

use App\Core\Customers\Application\Person\CustomerId;
use App\Core\Customers\Application\Person\PersonId;
use App\Core\Shared\Application\Transaction;
use Psr\Log\LoggerInterface;

/**
 * Staff end every session and every remembered device of the account of one person (plan 31, section 6.3, R-31-18): the
 * security version of the account rises, which ends its sessions at their next request, and its device rows of the
 * customer area are removed, which ends "stay signed in". Open links are bound to that version, so they end with it, and
 * a mail that still waits with one of them is refused at dispatch. The staff area, colleagues, other customers and the
 * data of the person are not touched.
 *
 * Only for an active account: nobody else has a session, and somebody invited would lose the invitation instead.
 */
final readonly class EndCustomerSessions
{
    public const string ENDED = 'ended';

    /** The person has no account that somebody could be signed in to. */
    public const string INACTIVE = 'inactive';

    public const string UNKNOWN = 'unknown';

    public function __construct(
        private CustomerAccounts $accounts,
        private EndCustomerAccess $access,
        private RegistrationLocks $locks,
        private Transaction $transaction,
        private LoggerInterface $securityLogger,
    ) {
    }

    /** @return self::ENDED|self::INACTIVE|self::UNKNOWN unknown also for a customer in the trash and for a person of another customer */
    public function __invoke(string $actor, CustomerId $customer, PersonId $person): string
    {
        return $this->locks->customer($customer, function () use ($actor, $customer, $person): string {
            $holder = $this->accounts->holder($person);

            if (!$holder instanceof AccountHolder || $holder->trashed || !$holder->belongsTo($customer)) {
                return self::UNKNOWN;
            }
            $accountId = $holder->accountId;

            if (null === $accountId || AccountState::Active !== $holder->state) {
                return self::INACTIVE;
            }

            if (!$this->end($accountId, $holder->securityVersion)) {
                // Somebody wrote in spite of the lock. Nothing changed here; what stands now is the answer.
                return true === $this->accounts->holder($person)?->trashed ? self::UNKNOWN : self::INACTIVE;
            }
            $this->securityLogger->info('Customer sessions ended by staff.', ['event' => 'customer_sessions_ended', 'result' => 'success', 'actorId' => $actor, 'accountId' => $accountId]);

            return self::ENDED;
        });
    }

    private function end(string $accountId, int $securityVersion): bool
    {
        return true === $this->transaction->runWriting(function () use ($accountId, $securityVersion): bool {
            if (null === $this->accounts->raiseVersion($accountId, $securityVersion)) {
                return false;
            }
            $this->access->endAccount($accountId);

            return true;
        });
    }
}
