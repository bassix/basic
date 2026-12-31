<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProcessorInterface;
use App\Core\CustomerAccount\Application\SubmitCustomerComment;
use App\Core\CustomerAccount\Presentation\Security\CustomerUser;
use App\Core\Shared\Application\AntiSpam\Submission;
use App\Core\Shared\Application\FormTokens;
use App\Core\Shared\Application\JsonBody;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\Security\Core\Authentication\Token\Storage\TokenStorageInterface;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;

/** @implements ProcessorInterface<mixed, JsonResponse> */
final readonly class CustomerCommentProcessor implements ProcessorInterface
{
    /** As the visitor's route: a comment is longer than the other bodies of the area. */
    private const int MAX_BODY_BYTES = 65536;

    public function __construct(private TokenStorageInterface $tokens, private SubmitCustomerComment $submit)
    {
    }

    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): JsonResponse
    {
        $user = $this->tokens->getToken()?->getUser();
        $request = $context['request'] ?? null;

        if (!$user instanceof CustomerUser || !$request instanceof Request) {
            throw new AccessDeniedException();
        }
        // Who writes is the person of the session; an address or an id in the body plays no part.
        $payload = JsonBody::object($context['request'] ?? null, self::MAX_BODY_BYTES);

        if (isset($payload['parent']) && !\is_string($payload['parent'])) {
            $payload['parent'] = 'invalid';
        }
        ($this->submit)($user->id, $user->customerId, $user->securityVersion, Submission::fromRequest($request, FormTokens::COMMENT, $payload));

        return new JsonResponse(['status' => 'accepted'], Response::HTTP_ACCEPTED);
    }
}
