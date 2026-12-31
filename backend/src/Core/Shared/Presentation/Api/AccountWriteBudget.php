<?php

declare(strict_types=1);

namespace App\Core\Shared\Presentation\Api;

use App\Core\Shared\Application\AccountWriteAdmission;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Symfony\Bundle\SecurityBundle\Security;
use Symfony\Component\DependencyInjection\Attribute\Target;
use Symfony\Component\RateLimiter\RateLimiterFactoryInterface;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;

final readonly class AccountWriteBudget implements AccountWriteAdmission
{
    public function __construct(
        private Security $security,
        #[Target('account_write')]
        private RateLimiterFactoryInterface $limiter,
    ) {
    }

    public function admit(): string
    {
        $id = $this->security->getUser()?->getUserIdentifier() ?? throw new AccessDeniedException();

        try {
            $limit = $this->limiter->create(hash('sha256', $id))->consume();
        } catch (\Throwable) {
            throw new Rejected(Rejection::StoreUnavailable);
        }

        if (!$limit->isAccepted()) {
            throw new Rejected(Rejection::RateLimited, max(1, $limit->getRetryAfter()->getTimestamp() - time()));
        }

        return $id;
    }
}
