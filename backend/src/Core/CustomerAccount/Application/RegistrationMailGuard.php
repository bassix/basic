<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Application;

use App\Core\Identity\Application\Area\LinkRecord;
use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Application\NotificationGuard;
use App\Core\Shared\Module\ModuleRegistry;

/**
 * A queued confirmation mail goes out only while its link could still be redeemed (plan 31, R-31-96): the mail belongs to
 * the current generation of its registration, the customer area is on, and the rule of the link check has nothing against
 * it. Trash, restore, a newer request, the daily task, redemption and deletion all end the generation. An invitation, a
 * closed registration or a customer in the trash leaves it alone, and the mail is cancelled unsent as well.
 */
final readonly class RegistrationMailGuard implements NotificationGuard
{
    public function __construct(private Registrations $registrations, private RegistrationLinkRule $rule, private ModuleGate $modules)
    {
    }

    public function refusal(string $occasion, string $recordId): ?string
    {
        $link = LinkRecord::fromMailRecordId($recordId);

        if (RegistrationDecision::CONFIRM !== $occasion || !$link instanceof LinkRecord) {
            return null;
        }
        $registration = $this->registrations->find($link->id);

        if (!$registration instanceof Registration) {
            return 'registration_unknown';
        }

        if ($registration->generation !== $link->generation) {
            return 'registration_replaced';
        }

        if (!$this->modules->isActive(ModuleRegistry::CUSTOMER_ACCOUNT)) {
            return 'registration_area_off';
        }
        [$reason] = $this->rule->judge($registration);

        return null === $reason ? null : 'registration_' . $reason;
    }
}
