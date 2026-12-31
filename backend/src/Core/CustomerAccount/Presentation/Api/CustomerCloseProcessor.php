<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProcessorInterface;
use App\Core\CustomerAccount\Application\CloseCustomerAccount;
use App\Core\CustomerAccount\Presentation\Security\CustomerUser;
use App\Core\Shared\Application\JsonBody;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\Security\Core\Authentication\Token\Storage\TokenStorageInterface;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;
use Symfony\Component\Security\Http\RememberMe\RememberMeHandlerInterface;

/**
 * Closes the account of the session and signs this browser out: its session row and both cookies go at once, every other
 * session ends at its next request.
 *
 * @implements ProcessorInterface<mixed, null>
 */
final readonly class CustomerCloseProcessor implements ProcessorInterface
{
    public function __construct(
        private TokenStorageInterface $tokens,
        private CloseCustomerAccount $close,
        #[Autowire(service: 'app.customer_remember_me')]
        private RememberMeHandlerInterface $rememberMe,
    ) {
    }

    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): null
    {
        $user = $this->tokens->getToken()?->getUser();
        $request = $context['request'] ?? null;

        if (!$user instanceof CustomerUser || !$request instanceof Request) {
            throw new AccessDeniedException();
        }
        $body = JsonBody::object($context['request'] ?? null, members: ['password']);
        ($this->close)($user->id, $user->securityVersion, $body['password'] ?? null, $request->getClientIp() ?? 'unknown');
        $this->rememberMe->clearRememberMeCookie();
        $request->getSession()->invalidate();
        $this->tokens->setToken(null);

        return null;
    }
}
