<?php

declare(strict_types=1);

namespace App\Core\Identity\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProcessorInterface;
use App\Core\Identity\Application\CheckPasswordReset;
use App\Core\Shared\Application\FormToken;
use App\Core\Shared\Application\JsonBody;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Symfony\Component\HttpFoundation\Request;

/**
 * `POST /api/password/check`: body limits first (JsonBody), only the member `token`, then the read-only check. Answers
 * 204 for a link that can still be used, the neutral 410 for every other. No form token: nothing is written.
 *
 * @implements ProcessorInterface<mixed, null>
 */
final readonly class PasswordCheckProcessor implements ProcessorInterface
{
    public function __construct(private CheckPasswordReset $check, private RecoveryEntry $entries)
    {
    }

    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): null
    {
        $body = JsonBody::object($context['request'] ?? null, members: ['token', 'hp', 'ts0', 'ts', 'nonce', 'sig']);
        $request = $context['request'];
        \assert($request instanceof Request);
        $guard = [] !== array_intersect(array_keys($body), ['ts0', 'ts', 'nonce', 'sig']);
        $token = \App\Core\Shared\Application\AntiSpam\Submission::fromRequest($request, 'reset', $body)->token;

        if ($guard && !$token instanceof FormToken) {
            throw new Rejected(Rejection::TokenInvalid);
        }
        $entry = $token instanceof FormToken ? $this->entries->of($token, false) : 'admin';
        ($this->check)($request->getClientIp() ?? '', $body['token'] ?? null, $entry);

        return null;
    }
}
