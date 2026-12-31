<?php

declare(strict_types=1);

namespace App\Core\Identity\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProcessorInterface;
use App\Core\Identity\Application\PasswordPolicy;
use App\Core\Identity\Application\RequestEmailChange;
use App\Core\Identity\Presentation\Security\SessionEntry;
use App\Core\Identity\Presentation\Security\StaffUser;
use App\Core\Shared\Application\JsonBody;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\Security\Core\Authentication\Token\Storage\TokenStorageInterface;
use Symfony\Component\Security\Core\Authorization\AuthorizationCheckerInterface;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;

/** @implements ProcessorInterface<mixed, null> */
final readonly class EmailChangeProcessor implements ProcessorInterface
{
    public function __construct(
        private RequestEmailChange $change,
        private TokenStorageInterface $tokens,
        private AuthorizationCheckerInterface $authorization,
    ) {
    }

    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): null
    {
        $request = $context['request'] ?? null;
        $user = $this->tokens->getToken()?->getUser();

        if (!$request instanceof Request || !$user instanceof StaffUser) {
            throw new AccessDeniedException();
        }
        $body = JsonBody::object($context['request'] ?? null, members: ['newEmail', 'password', 'entry']);
        $sessionEntry = SessionEntry::of($request, $user);
        $entry = array_key_exists('entry', $body) ? $body['entry'] : $sessionEntry;

        if (!\is_string($entry)) {
            throw PasswordPolicy::violation('entry', 'invalid');
        }

        // Staff can edit a shared profile on the website, but only customers can sign in there.
        if ('account' === $entry && !\in_array('ROLE_CUSTOMER', $user->getRoles(), true)) {
            $entry = 'admin';
        }
        $validEntry = \in_array($entry, ['admin', 'account'], true);
        $canUseEntry = $validEntry && $this->authorization->isGranted($entry . '.access');

        if (!$canUseEntry) {
            throw PasswordPolicy::violation('entry', 'invalid');
        }
        ($this->change)(
            $user->getUserIdentifier(),
            $body['newEmail'] ?? null,
            $body['password'] ?? null,
            $request->getClientIp() ?? 'unknown',
            $sessionEntry,
            $entry,
            $user->securityVersion,
        );

        return null;
    }
}
