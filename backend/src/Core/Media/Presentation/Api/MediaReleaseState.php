<?php

declare(strict_types=1);

namespace App\Core\Media\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProcessorInterface;
use App\Core\Media\Application\MediaRelease;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Exception\AccessDeniedHttpException;
use Symfony\Component\Security\Core\Authentication\Token\Storage\TokenStorageInterface;

/** @implements ProcessorInterface<mixed, JsonResponse> */
final readonly class MediaReleaseState implements ProcessorInterface
{
    public function __construct(private MediaRelease $release, private TokenStorageInterface $tokens)
    {
    }

    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): JsonResponse
    {
        $request = $context['request'] ?? null;
        $actor = $this->tokens->getToken()?->getUserIdentifier();

        if (!$request instanceof Request || null === $actor) {
            throw new AccessDeniedHttpException();
        }
        $item = $this->release->change((string) ($uriVariables['id'] ?? ''), MediaInput::body($request), $actor);

        foreach (['alt', 'title', 'caption'] as $field) {
            $item[$field] = (object) $item[$field];
        }

        return new JsonResponse($item);
    }
}
