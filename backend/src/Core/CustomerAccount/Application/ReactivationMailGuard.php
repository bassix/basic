<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Application;

use App\Core\Identity\Application\Area\LinkRecord;
use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Application\NotificationGuard;
use App\Core\Shared\Module\ModuleRegistry;

/**
 * "Your account works again" goes out only while it does, and only for the reactivation it was asked for: an account that
 * was shut again, a customer who was moved to the trash or deleted, and a customer area that is switched off all cancel
 * the waiting mail. So does anything else that raised the version of the account since then. Whoever shuts the account
 * and opens it again without a notice has decided anew, although the account works as before. The notices of the accounts
 * of today have another record id and are not judged here.
 */
final readonly class ReactivationMailGuard implements NotificationGuard
{
    public function __construct(private CustomerAccounts $accounts, private ModuleGate $modules)
    {
    }

    public function refusal(string $occasion, string $recordId): ?string
    {
        $record = LinkRecord::fromMailRecordId($recordId);

        if (ManageCustomerAccess::MAIL !== $occasion || !$record instanceof LinkRecord) {
            return null;
        }
        $account = $this->accounts->find($record->id);

        if (!$account instanceof CustomerAccount || !$account->active || !$this->modules->isActive(ModuleRegistry::CUSTOMER_ACCOUNT)) {
            return 'account_inactive';
        }

        return $account->securityVersion === $record->generation ? null : 'account_changed';
    }
}
