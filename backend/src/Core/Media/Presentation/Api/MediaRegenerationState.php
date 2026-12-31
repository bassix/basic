<?php

declare(strict_types=1);

namespace App\Core\Media\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProcessorInterface;
use App\Core\Media\Application\MediaRegeneration;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Exception\BadRequestHttpException;

/** @implements ProcessorInterface<mixed, JsonResponse> */
final readonly class MediaRegenerationState implements ProcessorInterface
{
    public function __construct(private MediaRegeneration $regeneration)
    {
    }

    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): JsonResponse
    {
        $request = $context['request'] ?? null;

        if (!$request instanceof Request) {
            throw new BadRequestHttpException();
        }
        $item = $this->regeneration->request((string) ($uriVariables['id'] ?? ''), MediaInput::body($request));

        foreach (['alt', 'title', 'caption'] as $field) {
            $item[$field] = (object) $item[$field];
        }

        return new JsonResponse($item, 202);
    }
}
