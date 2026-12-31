<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

use App\Core\Identity\Domain\Profile;
use App\Core\Identity\Domain\User;
use App\Core\Identity\Domain\UserStatus;
use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Module\ModuleRegistry;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;

/** Application checks also cover direct calls; route permissions alone cannot protect mixed rows. */
final readonly class CustomerWriteGuard
{
    public function __construct(private Users $users, private PermissionCatalog $permissions, private ModuleGate $modules)
    {
    }

    public function check(string $actorId, User $user, CustomerWrite $write): void
    {
        if (!in_array(Profile::Customer, $user->profiles(), true)) {
            throw new UnknownAccount();
        }

        if (!in_array($write->action, ['trash', 'delete'], true) && !$this->modules->isActive(ModuleRegistry::CUSTOMERS)) {
            throw new UnknownAccount();
        }
        $delete = in_array($write->action, ['trash', 'restore', 'delete'], true);
        $action = $delete ? 'customers.delete' : 'customers.write';
        $actions = $this->actorActions($actorId, $action);
        $staff = array_any($user->profiles(), static fn (Profile $profile): bool => Profile::Customer !== $profile);
        $staffAction = match ($write->action) {
            'trash', 'restore', 'delete' => 'users.delete',
            'invite'                     => 'users.invite',
            'edit'                       => 'users.profiles',
            default                      => 'users.deactivate',
        };

        if ($staff && !in_array($staffAction, $actions, true)) {
            throw new Rejected(Rejection::StaffAccess);
        }

        if ($staff && !$write->fresh) {
            throw new Rejected(Rejection::PasswordConfirmationRequired);
        }

        if ($user->version() !== $write->version) {
            throw new Rejected(Rejection::VersionConflict, members: ['currentVersion' => $user->version()]);
        }

        if ($actorId === $user->id) {
            throw new Rejected(Rejection::OwnAccount);
        }
    }

    /** @return list<string> */
    public function actorActions(string $actorId, string $action): array
    {
        $actor = $this->users->byId($actorId);
        $actions = $actor instanceof User && UserStatus::Active === $actor->status()
            ? $this->permissions->actionsFor(...$actor->profiles()) : [];

        if (!in_array('admin.access', $actions, true) || !in_array($action, $actions, true)) {
            throw new AccessDeniedException();
        }

        return $actions;
    }
}
