<?php

declare(strict_types=1);

namespace App\Core\Identity\Presentation\Security;

use App\Core\Identity\Application\AcceptInvitation;
use App\Core\Identity\Application\AccountScope;
use App\Core\Identity\Application\CustomerDirectory;
use App\Core\Identity\Application\LiveOwnAccount;
use App\Core\Identity\Application\UnknownAccount;
use Symfony\Bundle\SecurityBundle\Security;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;

final readonly class AddressAccess implements AccountScope
{
    public function __construct(private Security $security, private LiveOwnAccount $live, private CustomerDirectory $directory, private LockFactory $locks)
    {
    }

    public function within(?string $adminTarget, callable $work): mixed
    {
        $actor = $this->security->getUser();

        if (!$actor instanceof StaffUser || (null !== $adminTarget && (!$this->security->isGranted('admin.access') || !$this->security->isGranted('customers.read')))) {
            throw new AccessDeniedException();
        }
        $id = $adminTarget ?? $actor->id;
        $lock = $this->locks->createLock(AcceptInvitation::lockKey($id));
        $lock->acquire(true);

        try {
            if (null === $adminTarget) {
                $this->live->get($id, 'account', $actor->securityVersion);
            }
            $this->directory->account($id);

            return $work($id);
        } catch (UnknownAccount) {
            throw new NotFoundHttpException();
        } finally {
            $lock->release();
        }
    }
}
