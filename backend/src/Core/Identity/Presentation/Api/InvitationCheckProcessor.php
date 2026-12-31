<?php

declare(strict_types=1);

namespace App\Core\Identity\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProcessorInterface;
use App\Core\Identity\Application\CheckInvitation;
use App\Core\Shared\Application\JsonBody;
use Symfony\Component\HttpFoundation\Request;

/**
 * `POST /api/invitations/check`: body limits first (JsonBody), only the member `token`, then the read-only check.
 * Answers 204 for a link that can still be used, the neutral 410 for every other. No form token: nothing is written.
 *
 * @implements ProcessorInterface<mixed, null>
 */
final readonly class InvitationCheckProcessor implements ProcessorInterface
{
    public function __construct(private CheckInvitation $check)
    {
    }

    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): null
    {
        $body = JsonBody::object($context['request'] ?? null, members: ['token']);
        $request = $context['request'];
        \assert($request instanceof Request);
        ($this->check)($request->getClientIp() ?? '', $body['token'] ?? null);

        return null;
    }
}
