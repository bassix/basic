<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Application;

use App\Core\Identity\Application\Area\AreaLink;
use App\Core\Identity\Application\Area\InvitationLinks;
use App\Core\Identity\Application\Area\PasswordResetLinks;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Application\NotificationGuard;
use App\Core\Shared\Module\ModuleRegistry;

/**
 * The two mails with a link that sets a password, the invitation and the reset, go out only while that link could still
 * be used (plan 31, R-31-35, R-31-38): the customer area is on, and the rule its page asks has nothing against the link.
 * Whatever ends access here ends the row of the link too. A registration mode of `off` and an account changed by other
 * means leave the row alone, so the row cannot say it; the mail is cancelled unsent with the reason.
 */
final readonly class PasswordLinkMailGuard implements NotificationGuard
{
    public function __construct(
        private InvitationLinks $invitations,
        private InvitationLinkRule $invitationRule,
        private PasswordResetLinks $resets,
        private PasswordResetLinkRule $resetRule,
        private ModuleGate $modules,
        private Clock $clock,
    ) {
    }

    public function refusal(string $occasion, string $recordId): ?string
    {
        [$links, $rule, $name] = match ($occasion) {
            InvitationMail::OCCASION => [$this->invitations, $this->invitationRule, 'invitation_'],
            SendCustomerReset::MAIL  => [$this->resets, $this->resetRule, 'password_reset_'],
            default                  => [null, null, ''],
        };
        $link = $links?->byRecord($recordId);

        if (!$link instanceof AreaLink || null === $rule) {
            // Another mail, the link of a staff account, or a record that is gone: the guards of Identity judge it.
            return null;
        }

        if (!$this->modules->isActive(ModuleRegistry::CUSTOMER_ACCOUNT)) {
            return $name . 'area_off';
        }
        [$reason] = $rule->judge($link, $this->clock->now());

        return null === $reason ? null : $name . $reason;
    }
}
