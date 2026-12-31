<?php

declare(strict_types=1);

namespace App\Core\Identity\Presentation\Security;

use App\Core\Identity\Application\LiveOwnAccount;
use App\Core\Identity\Application\PermissionCatalog;
use App\Core\Shared\Application\ActingStaff;
use Symfony\Bundle\SecurityBundle\Security;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;

/** Reads the account again: active, the security version of the session, still with the administration and with the action. */
final readonly class LiveActingStaff implements ActingStaff
{
    public function __construct(private Security $security, private LiveOwnAccount $accounts, private PermissionCatalog $permissions)
    {
    }

    public function assertStillMay(string $action): void
    {
        $actor = $this->security->getUser();

        if (!$actor instanceof StaffUser) {
            throw new AccessDeniedException();
        }
        $user = $this->accounts->get($actor->id, 'admin', $actor->securityVersion);

        if (!\in_array($action, $this->permissions->actionsFor(...$user->profiles()), true)) {
            throw new AccessDeniedException();
        }
    }
}
