<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProcessorInterface;
use App\Core\CustomerAccount\Application\ChangeCustomerPassword;
use App\Core\CustomerAccount\Presentation\Security\CustomerUser;
use App\Core\Identity\Application\Area\SessionDevice;
use App\Core\Shared\Application\JsonBody;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\Security\Core\Authentication\Token\Storage\TokenStorageInterface;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;

/** @implements ProcessorInterface<mixed, null> */
final readonly class CustomerPasswordChangeProcessor implements ProcessorInterface
{
    public function __construct(
        private TokenStorageInterface $tokens,
        private ChangeCustomerPassword $change,
        private CustomerSessionRenewal $renew,
        private SessionDevice $device,
    ) {
    }

    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): null
    {
        $user = $this->tokens->getToken()?->getUser();
        $request = $context['request'] ?? null;

        if (!$user instanceof CustomerUser || !$request instanceof Request) {
            throw new AccessDeniedException();
        }
        $body = JsonBody::object($context['request'] ?? null, members: ['currentPassword', 'newPassword']);
        $change = ($this->change)($user->id, $user->securityVersion, $body['currentPassword'] ?? null, $body['newPassword'] ?? null, $request->getClientIp() ?? 'unknown', $this->device->id());
        ($this->renew)($request, $change, true);

        return null;
    }
}
