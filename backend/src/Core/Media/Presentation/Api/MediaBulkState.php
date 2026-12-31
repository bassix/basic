<?php

declare(strict_types=1);

namespace App\Core\Media\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProcessorInterface;
use App\Core\Media\Application\MediaAdmin;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Exception\BadRequestHttpException;
use Symfony\Component\Security\Core\Authorization\AuthorizationCheckerInterface;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;

/** @implements ProcessorInterface<mixed, JsonResponse> */
final readonly class MediaBulkState implements ProcessorInterface
{
    public function __construct(private MediaAdmin $admin, private AuthorizationCheckerInterface $authorization)
    {
    }

    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): JsonResponse
    {
        $request = $context['request'] ?? null;

        if (!$request instanceof Request) {
            throw new BadRequestHttpException();
        }
        $body = MediaInput::body($request);
        $action = match ($body['action'] ?? null) {
            'move'   => 'media.update',
            'delete' => 'media.delete',
            default  => throw new Rejected(Rejection::Validation),
        };

        if (!$this->authorization->isGranted($action)) {
            throw new AccessDeniedException();
        }

        try {
            $result = $this->admin->bulk($body);
        } catch (Rejected $error) {
            if (Rejection::InUse === $error->reason && isset($error->members['assets'])) {
                $members = $error->members;
                $members['assets'] = array_map(fn (array $row): array => $this->authorization->isGranted('media.read', $row['id']) ? $row : array_replace($row, ['items' => []]), $members['assets']);

                throw new Rejected(Rejection::InUse, previous: $error, members: $members);
            }

            throw $error;
        }
        $result['items'] = array_map(function (array $item): array {
            if (!$this->authorization->isGranted('media.read', $item['id'])) {
                return MediaAdminProjection::acknowledgement($item);
            }

            foreach (['title', 'alt', 'caption'] as $field) {
                $item[$field] = (object) $item[$field];
            }

            return $item;
        }, $result['items']);

        return new JsonResponse($result);
    }
}
