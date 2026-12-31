<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProviderInterface;
use App\Core\CustomerAccount\Application\CustomerAccounts;
use App\Core\CustomerAccount\Presentation\Api\Resource\CustomerSessionState;
use App\Core\CustomerAccount\Presentation\Security\CustomerUser;
use Symfony\Bundle\SecurityBundle\Security;

/** @implements ProviderInterface<CustomerSessionState> */
final readonly class CustomerSessionProvider implements ProviderInterface
{
    public function __construct(private Security $security, private CustomerAccounts $accounts)
    {
    }

    public function provide(Operation $operation, array $uriVariables = [], array $context = []): CustomerSessionState
    {
        $user = $this->security->getUser();

        return CustomerSessionState::of($user instanceof CustomerUser ? $this->accounts->find($user->id) : null);
    }
}
