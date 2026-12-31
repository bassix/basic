<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Application;

use App\Core\Identity\Application\Area\AreaLink;
use App\Core\Identity\Application\Area\EmailChangeLinks;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Application\NotificationGuard;
use App\Core\Shared\Module\ModuleRegistry;

/**
 * A queued mail with the link for a new address goes out only while that link could still be confirmed (plan 31,
 * R-31-35, R-31-38): the customer area is on, and the rule of the confirmation has nothing against the link. A new
 * password, "End all sessions", a deactivation, the trash and another customer who took the address in the meantime
 * all leave the row of the link alone, so the row cannot say it; the mail is cancelled unsent with the reason.
 */
final readonly class EmailChangeMailGuard implements NotificationGuard
{
    public function __construct(private EmailChangeLinks $links, private EmailChangeLinkRule $rule, private ModuleGate $modules, private Clock $clock)
    {
    }

    public function refusal(string $occasion, string $recordId): ?string
    {
        if (RequestCustomerEmailChange::MAIL !== $occasion) {
            return null;
        }
        $link = $this->links->byRecord($recordId);

        if (!$link instanceof AreaLink) {
            // The link of a staff account, or a record that is gone: the guard of Identity judges it.
            return null;
        }

        if (!$this->modules->isActive(ModuleRegistry::CUSTOMER_ACCOUNT)) {
            return 'email_change_area_off';
        }
        [$reason] = $this->rule->judge($link, $this->clock->now());

        return null === $reason ? null : 'email_change_' . $reason;
    }
}
