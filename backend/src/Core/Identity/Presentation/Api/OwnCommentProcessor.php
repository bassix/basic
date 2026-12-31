<?php

declare(strict_types=1);

namespace App\Core\Identity\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProcessorInterface;
use App\Core\Identity\Application\SubmitOwnComment;
use App\Core\Identity\Presentation\Security\StaffUser;
use App\Core\Shared\Application\AntiSpam\Submission;
use App\Core\Shared\Application\FormTokens;
use App\Core\Shared\Application\JsonBody;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Exception\BadRequestHttpException;
use Symfony\Component\HttpKernel\Exception\UnauthorizedHttpException;
use Symfony\Component\Security\Core\Authentication\Token\Storage\TokenStorageInterface;

/** @implements ProcessorInterface<mixed, JsonResponse> */
final readonly class OwnCommentProcessor implements ProcessorInterface
{
    private const int MAX_BODY_BYTES = 65536;

    public function __construct(private SubmitOwnComment $submit, private TokenStorageInterface $tokens)
    {
    }

    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): JsonResponse
    {
        $user = $this->tokens->getToken()?->getUser();

        if (!$user instanceof StaffUser) {
            throw new UnauthorizedHttpException('Session');
        }
        $request = $context['request'] ?? null;

        if (!$request instanceof Request) {
            throw new BadRequestHttpException();
        }
        $payload = JsonBody::object($context['request'] ?? null, self::MAX_BODY_BYTES);
        unset($payload['email']);

        if (isset($payload['parent']) && !\is_string($payload['parent'])) {
            $payload['parent'] = 'invalid';
        }
        ($this->submit)($user->id, $user->securityVersion, Submission::fromRequest($request, FormTokens::COMMENT, $payload));

        return new JsonResponse(['status' => 'accepted'], 202, ['Cache-Control' => 'private, no-store']);
    }
}
