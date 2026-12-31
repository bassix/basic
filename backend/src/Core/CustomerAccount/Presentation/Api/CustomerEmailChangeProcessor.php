<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProcessorInterface;
use App\Core\CustomerAccount\Application\RequestCustomerEmailChange;
use App\Core\CustomerAccount\Presentation\Security\CustomerUser;
use App\Core\Shared\Application\JsonBody;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\Security\Core\Authentication\Token\Storage\TokenStorageInterface;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;

/** @implements ProcessorInterface<mixed, Response> */
final readonly class CustomerEmailChangeProcessor implements ProcessorInterface
{
    public function __construct(private TokenStorageInterface $tokens, private RequestCustomerEmailChange $request)
    {
    }

    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): Response
    {
        $user = $this->tokens->getToken()?->getUser();
        $request = $context['request'] ?? null;

        if (!$user instanceof CustomerUser || !$request instanceof Request) {
            throw new AccessDeniedException();
        }
        $body = JsonBody::object($context['request'] ?? null, members: ['newEmail', 'password']);
        ($this->request)($user->id, $user->securityVersion, $body['newEmail'] ?? null, $body['password'] ?? null, $request->getClientIp() ?? 'unknown');

        return new Response(null, Response::HTTP_ACCEPTED, ['Cache-Control' => 'no-store']);
    }
}
