<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Application;

use App\Core\Customers\Application\Person\CustomerAccess;
use App\Core\Customers\Application\Person\CustomerId;
use App\Core\Customers\Application\Person\PersonId;
use App\Core\Identity\Application\Area\AccountDevices;
use App\Core\Identity\Application\Area\AreaLinks;
use App\Core\Shared\Application\Clock;

/**
 * What somebody signs in with ends for good (plan 31, R-31-57, R-31-58, R-31-102, R-31-103): every remembered device
 * and every open link of the account, whatever its purpose. The sessions end through the security version, which the
 * caller raises in the same transaction. Nothing here can be taken back: a restored or reactivated customer signs in
 * again or gets a new link. A mail whose link ended here is refused at dispatch.
 */
final readonly class EndCustomerAccess implements CustomerAccess
{
    public function __construct(private CustomerAccounts $accounts, private AccountDevices $devices, private AreaLinks $links, private Clock $clock)
    {
    }

    public function endForCustomer(CustomerId $customer): void
    {
        foreach ($this->accounts->holdersOf($customer) ?? [] as $holder) {
            $this->endOf($holder);
        }
    }

    public function endForPerson(PersonId $person): void
    {
        $this->endOf($this->accounts->holder($person));
    }

    /** The same by the id of the account. Inside the caller's transaction and under the customer's lock. */
    public function endAccount(string $accountId): void
    {
        $this->devices->endAll($accountId);
        $this->links->revokeAll($accountId, $this->clock->now());
    }

    /**
     * The same after the customer's own change: only the device of the session that made it goes along to the version the
     * change produced. Inside the caller's transaction, after the statement that raised the version.
     *
     * @return bool whether that device was still there (`AccountDevices::endAllKeeping`)
     */
    public function endAccountKeeping(string $accountId, ?string $deviceId, int $from, int $to): bool
    {
        $this->links->revokeAll($accountId, $this->clock->now());

        return $this->devices->endAllKeeping($accountId, $deviceId, $from, $to);
    }

    private function endOf(?AccountHolder $holder): void
    {
        if (null !== $holder?->accountId) {
            $this->endAccount($holder->accountId);
        }
    }
}
