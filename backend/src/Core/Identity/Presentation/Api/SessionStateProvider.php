<?php

declare(strict_types=1);

namespace App\Core\Identity\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProviderInterface;
use App\Core\Identity\Application\FindAccount;
use App\Core\Identity\Presentation\Api\Resource\SessionState;
use Symfony\Bundle\SecurityBundle\Security;

/** @implements ProviderInterface<SessionState> */
final readonly class SessionStateProvider implements ProviderInterface
{
    public function __construct(private Security $security, private FindAccount $accounts)
    {
    }

    public function provide(Operation $operation, array $uriVariables = [], array $context = []): SessionState
    {
        $id = $this->security->getUser()?->getUserIdentifier();

        return SessionState::of(null === $id ? null : ($this->accounts)($id));
    }
}
