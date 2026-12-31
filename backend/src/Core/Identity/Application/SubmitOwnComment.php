<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

use App\Core\Identity\Domain\Profile;
use App\Core\Shared\Application\AntiSpam\Submission;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;

/** Account -> comment admission -> mail admission: deletion cannot race a new account attachment. */
final readonly class SubmitOwnComment
{
    public function __construct(private LiveOwnAccount $accounts, private AccountComments $comments, private LockFactory $locks)
    {
    }

    public function __invoke(string $id, int $version, Submission $submission): void
    {
        $lock = $this->locks->createLock(AcceptInvitation::lockKey($id));
        $lock->acquire(true);

        try {
            $user = $this->accounts->get($id, 'account', $version);

            if (!\in_array(Profile::Customer, $user->profiles(), true)) {
                throw new AccessDeniedException();
            }

            $this->comments->submit($submission, $user->id, $user->displayName());
        } finally {
            $lock->release();
        }
    }
}
