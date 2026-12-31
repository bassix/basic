<?php

declare(strict_types=1);

namespace App\Core\Media\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProcessorInterface;
use App\Core\Media\Application\MediaBulkActions;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Exception\AccessDeniedHttpException;
use Symfony\Component\HttpKernel\Exception\BadRequestHttpException;
use Symfony\Component\Security\Core\Authentication\Token\Storage\TokenStorageInterface;
use Symfony\Component\Security\Core\Authorization\AuthorizationCheckerInterface;

/**
 * One processor for the per-file bulk endpoints (#970). The route default `_action` is the permission (checked
 * before this runs); it is asked again for every file so that a later object rule needs no new endpoint.
 *
 * @implements ProcessorInterface<mixed, JsonResponse>
 */
final readonly class MediaBulkItemsState implements ProcessorInterface
{
    public function __construct(private MediaBulkActions $bulk, private AuthorizationCheckerInterface $authorization, private TokenStorageInterface $tokens)
    {
    }

    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): JsonResponse
    {
        $request = $context['request'] ?? null;
        $actor = $this->tokens->getToken()?->getUserIdentifier();

        if (!$request instanceof Request || null === $actor) {
            throw new AccessDeniedHttpException();
        }
        $action = $request->attributes->get('_bulk');
        $permission = $request->attributes->get('_action');

        if (!is_string($action) || !is_string($permission)) {
            throw new BadRequestHttpException();
        }
        $result = $this->bulk->run($action, MediaInput::body($request), $actor, fn (string $id): bool => $this->authorization->isGranted($permission, $id));
        $result['results'] = array_map(function (array $row): array {
            if (isset($row['item']) && !$this->authorization->isGranted('media.read', $row['id'])) {
                $row['item'] = MediaAdminProjection::acknowledgement($row['item']);
                unset($row['previousFolderId']);
            } elseif (isset($row['item'])) {
                foreach (['title', 'alt', 'caption'] as $field) {
                    $row['item'][$field] = (object) $row['item'][$field];
                }
            }

            return $row;
        }, $result['results']);

        return new JsonResponse($result);
    }
}
