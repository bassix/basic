<?php

declare(strict_types=1);

namespace App\Core\Identity\Presentation\Security;

use App\Core\Identity\Application\LiveOwnAccount;
use App\Core\Identity\Application\PasswordPolicy;
use App\Core\Identity\Application\VerifyAccountPassword;
use App\Core\Shared\Application\ModuleDeletionActor;
use Symfony\Bundle\SecurityBundle\Security;
use Symfony\Component\HttpKernel\Exception\AccessDeniedHttpException;

final readonly class StaffModuleDeletionActor implements ModuleDeletionActor
{
    public function __construct(
        private Security $security,
        private LiveOwnAccount $accounts,
        private VerifyAccountPassword $verify,
    ) {
    }

    public function id(): string
    {
        return $this->staff()->id;
    }

    public function confirmPassword(#[\SensitiveParameter] mixed $password, string $client): void
    {
        $actor = $this->staff();
        $user = $this->accounts->get($actor->id, 'admin', $actor->securityVersion);

        if (!($this->verify)($user, $password, $client, 'admin')) {
            throw PasswordPolicy::violation('password', 'invalid');
        }
    }

    private function staff(): StaffUser
    {
        $actor = $this->security->getUser();

        return $actor instanceof StaffUser ? $actor : throw new AccessDeniedHttpException();
    }
}
