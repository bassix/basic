<?php

declare(strict_types=1);

namespace App\Core\Identity\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProcessorInterface;
use ApiPlatform\State\ProviderInterface;
use App\Core\Identity\Application\CloseOwnAccount;
use App\Core\Identity\Application\ExportOwnAccount;
use App\Core\Identity\Presentation\Security\DeviceSession;
use App\Core\Identity\Presentation\Security\SessionEntry;
use App\Core\Identity\Presentation\Security\StaffRememberMe;
use App\Core\Identity\Presentation\Security\StaffUser;
use App\Core\Shared\Application\JsonBody;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\StreamedJsonResponse;
use Symfony\Component\HttpKernel\Exception\UnauthorizedHttpException;
use Symfony\Component\Security\Core\Authentication\Token\Storage\TokenStorageInterface;
use Symfony\Component\Security\Core\Authorization\AuthorizationCheckerInterface;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;

/**
 * Own-account ids come only from the session; no URL, query or body member can select a different person.
 *
 * @implements ProviderInterface<StreamedJsonResponse>
 * @implements ProcessorInterface<mixed, null>
 */
final readonly class OwnDataState implements ProviderInterface, ProcessorInterface
{
    public function __construct(
        private ExportOwnAccount $export,
        private CloseOwnAccount $close,
        private TokenStorageInterface $tokens,
        private AuthorizationCheckerInterface $authorization,
        private StaffRememberMe $rememberMe,
    ) {
    }

    public function provide(Operation $operation, array $uriVariables = [], array $context = []): StreamedJsonResponse
    {
        [, $user] = $this->identity($context);
        $response = new StreamedJsonResponse(($this->export)($user->id, $user->securityVersion));
        $consume = $response->getCallback() ?? throw new \LogicException('The export response needs a stream callback.');
        $response->setCallback(function () use ($user, $consume): void {
            $this->export->stream($user->id, $consume);
        });
        $response->headers->set('Content-Disposition', 'attachment; filename="account.json"');
        $response->headers->set('Cache-Control', 'private, no-store');
        $response->headers->set('X-Content-Type-Options', 'nosniff');

        return $response;
    }

    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): null
    {
        [$request, $user] = $this->identity($context);
        $body = JsonBody::object($context['request'] ?? null, members: ['password']);
        $device = $request->getSession()->get(DeviceSession::KEY);
        ($this->close)(
            $user->id,
            $body['password'] ?? null,
            $request->getClientIp() ?? 'unknown',
            SessionEntry::of($request, $user),
            $user->securityVersion,
            is_string($device) ? $device : null,
        );

        $this->rememberMe->clearRememberMeCookie();
        $request->getSession()->invalidate();
        $this->tokens->setToken(null);

        return null;
    }

    /** @param array<string, mixed> $context
     * @return array{Request, StaffUser}
     */
    private function identity(array $context): array
    {
        $request = $context['request'] ?? null;
        $user = $this->tokens->getToken()?->getUser();

        if (!$user instanceof StaffUser) {
            throw new UnauthorizedHttpException('Session');
        }

        if (!$request instanceof Request || !$this->authorization->isGranted('account.access')) {
            throw new AccessDeniedException();
        }

        return [$request, $user];
    }
}
