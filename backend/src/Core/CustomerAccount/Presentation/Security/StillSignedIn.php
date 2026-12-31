<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Presentation\Security;

use App\Core\CustomerAccount\Application\CustomerAccount;
use App\Core\CustomerAccount\Application\CustomerAccounts;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;

/**
 * The firewall let a request in, and then the request waited for the lock of the customer. Whoever had the lock before may have
 * closed or deactivated the account, or ended its sessions. So everything the signed-in area writes, and its export, asks again
 * under the lock, before anything is read or compared (plan 31, R-31-126, R-31-139). What asks for the password compares the
 * same in `ConfirmCustomerPassword::held`, the link of a new address in `EmailChangeLinkRule`, a comment in `SubmitCustomerComment`.
 */
final readonly class StillSignedIn
{
    public function __construct(private CustomerAccounts $accounts)
    {
    }

    /** @return \Closure(): void throws `sign_in_required` */
    public function of(CustomerUser $user): \Closure
    {
        return function () use ($user): void {
            $account = $this->accounts->find($user->id);

            // The rule of the firewall itself: the same person and customer, active, the same security version.
            if (!$account instanceof CustomerAccount || !$user->isEqualTo(CustomerUser::of($account))) {
                throw new Rejected(Rejection::SignInRequired);
            }
        };
    }
}
