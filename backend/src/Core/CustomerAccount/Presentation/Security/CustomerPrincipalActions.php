<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Presentation\Security;

use App\Core\CustomerAccount\Application\AccountActions;
use App\Core\Identity\Application\PrincipalActions;
use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Module\ModuleRegistry;
use Symfony\Component\Security\Core\User\UserInterface;

/**
 * What a customer account may do (plan 31, R-31-13): exactly the actions the module declares, and only while the
 * account is usable and the module is on. Any other principal is not answered for.
 */
final readonly class CustomerPrincipalActions implements PrincipalActions
{
    public function __construct(private ModuleGate $modules)
    {
    }

    public function principal(): string
    {
        return 'customer account';
    }

    public function declared(): array
    {
        return AccountActions::ALL;
    }

    public function actionsOf(UserInterface $principal): ?array
    {
        if (!$principal instanceof CustomerUser) {
            return null;
        }

        return $principal->active && $this->modules->isActive(ModuleRegistry::CUSTOMER_ACCOUNT) ? AccountActions::ALL : [];
    }
}
