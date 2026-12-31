<?php

declare(strict_types=1);

namespace App\Core\Identity\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProcessorInterface;
use App\Core\Identity\Application\ConfirmPassword;
use App\Core\Identity\Application\UnknownAccount;
use App\Core\Identity\Presentation\Security\SessionEntry;
use App\Core\Identity\Presentation\Security\StaffUser;
use App\Core\Shared\Application\JsonBody;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\Security\Core\Authentication\Token\Storage\TokenStorageInterface;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;
use Symfony\Component\Security\Http\Authenticator\Token\PostAuthenticationToken;

/** @implements ProcessorInterface<mixed, null> */
final readonly class PasswordConfirmProcessor implements ProcessorInterface
{
    public function __construct(private TokenStorageInterface $tokens, private ConfirmPassword $confirm)
    {
    }

    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): null
    {
        $token = $this->tokens->getToken();
        $user = $token?->getUser();
        $request = $context['request'] ?? null;

        if (!$user instanceof StaffUser || !$request instanceof Request) {
            throw new AccessDeniedException();
        }
        $body = JsonBody::object($context['request'] ?? null, members: ['password']);

        try {
            ($this->confirm)(
                $user->getUserIdentifier(),
                $user->securityVersion,
                $body['password'] ?? null,
                $request->getClientIp() ?? 'unknown',
                SessionEntry::of($request, $user),
            );
        } catch (UnknownAccount) {
            throw new AccessDeniedException();
        }
        $request->getSession()->migrate(true);
        $this->tokens->setToken(new PostAuthenticationToken($user, 'staff', $user->getRoles()));

        return null;
    }
}
