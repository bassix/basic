<?php

declare(strict_types=1);

namespace App\Core\Identity\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProviderInterface;
use App\Core\Identity\Application\Account;
use App\Core\Identity\Application\FindAccount;
use App\Core\Identity\Application\PendingEmailChange;
use App\Core\Identity\Presentation\Api\Resource\Me;
use App\Core\Shared\Application\ModuleGate;
use Symfony\Bundle\SecurityBundle\Security;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;

/** @implements ProviderInterface<Me> */
final readonly class MeProvider implements ProviderInterface
{
    public function __construct(private Security $security, private FindAccount $accounts, private PendingEmailChange $pending, private ModuleGate $modules, #[\Symfony\Component\DependencyInjection\Attribute\Autowire('%app.content_model%')] private string $model = 'v3')
    {
    }

    public function provide(Operation $operation, array $uriVariables = [], array $context = []): Me
    {
        $id = $this->security->getUser()?->getUserIdentifier();
        $account = null === $id ? null : ($this->accounts)($id);

        return $account instanceof Account ? Me::of($account, $this->modules->activeIds(), $this->model, ($this->pending)($account)) : throw new AccessDeniedException();
    }
}
