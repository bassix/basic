<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

use App\Core\Identity\Domain\LinkPurpose;
use App\Core\Identity\Domain\Profile;
use App\Core\Identity\Domain\User;
use App\Core\Shared\Application\CustomerRegistrationMode;
use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Module\ModuleRegistry;

/** Staff invitation links retain their existing contract, including on mixed accounts. */
final readonly class CustomerInvitationPolicy
{
    public function __construct(private ModuleGate $modules, private CustomerRegistrationMode $registration)
    {
    }

    public function allows(?User $user, LinkPurpose $purpose): bool
    {
        return !$user instanceof User || LinkPurpose::Invite !== $purpose || [Profile::Customer] !== $user->profiles()
            || ($this->modules->isActive(ModuleRegistry::CUSTOMERS) && 'off' !== $this->registration->current());
    }
}
