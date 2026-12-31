<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProcessorInterface;
use App\Core\CustomerAccount\Application\ConfirmCustomerPassword;
use App\Core\CustomerAccount\Presentation\Security\CustomerUser;
use App\Core\Shared\Application\JsonBody;
use Psr\Log\LoggerInterface;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\Security\Core\Authentication\Token\Storage\TokenStorageInterface;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;
use Symfony\Component\Security\Http\Authenticator\Token\PostAuthenticationToken;

/** @implements ProcessorInterface<mixed, null> */
final readonly class CustomerPasswordConfirmProcessor implements ProcessorInterface
{
    public const string FIREWALL = 'customer';

    public function __construct(private TokenStorageInterface $tokens, private ConfirmCustomerPassword $confirm, private LoggerInterface $securityLogger)
    {
    }

    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): null
    {
        $user = $this->tokens->getToken()?->getUser();
        $request = $context['request'] ?? null;

        if (!$user instanceof CustomerUser || !$request instanceof Request) {
            throw new AccessDeniedException();
        }
        $body = JsonBody::object($context['request'] ?? null, members: ['password']);
        ($this->confirm)($user->id, $user->securityVersion, $body['password'] ?? null, $request->getClientIp() ?? 'unknown');
        // A new id for the stronger session; the device of the session stays the same.
        $request->getSession()->migrate(true);
        $this->tokens->setToken(new PostAuthenticationToken($user, self::FIREWALL, $user->getRoles()));
        $this->securityLogger->info('Remembered customer session password confirmed.', ['event' => 'customer_password_confirmed', 'result' => 'success', 'accountId' => $user->id]);

        return null;
    }
}
