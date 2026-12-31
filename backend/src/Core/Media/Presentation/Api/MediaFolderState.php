<?php

declare(strict_types=1);

namespace App\Core\Media\Presentation\Api;

use ApiPlatform\Metadata\Delete;
use ApiPlatform\Metadata\Get;
use ApiPlatform\Metadata\Operation;
use ApiPlatform\Metadata\Patch;
use ApiPlatform\Metadata\Post;
use ApiPlatform\State\ProcessorInterface;
use ApiPlatform\State\ProviderInterface;
use App\Core\Media\Application\MediaFolders;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Exception\BadRequestHttpException;
use Symfony\Component\Security\Core\Authentication\Token\Storage\TokenStorageInterface;

/** @implements ProviderInterface<Response>
 * @implements ProcessorInterface<mixed, Response> */
final readonly class MediaFolderState implements ProviderInterface, ProcessorInterface
{
    public function __construct(private MediaFolders $folders, private ?TokenStorageInterface $tokens = null)
    {
    }

    public function provide(Operation $operation, array $uriVariables = [], array $context = []): JsonResponse
    {
        $request = $context['request'] ?? null;

        if (!$request instanceof Request) {
            throw new BadRequestHttpException();
        }

        if ($operation instanceof Get && str_ends_with($operation->getUriTemplate() ?? '', '/deletion-preview')) {
            return new JsonResponse($this->folders->deletionPreview($uriVariables['id'] ?? '', MediaInput::number($request, 'version')));
        }

        return new JsonResponse($this->folders->read($uriVariables['id'] ?? null, $request->query->getString('parent', 'root'), $request->query->getString('q'), $request->query->getString('scope', 'folder'), MediaInput::number($request, 'page', '1'), MediaInput::number($request, 'limit', '20')));
    }

    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): Response
    {
        $request = $context['request'] ?? null;

        if (!$request instanceof Request) {
            throw new BadRequestHttpException();
        }

        if ($operation instanceof Post && str_ends_with($operation->getUriTemplate() ?? '', '/move')) {
            return new JsonResponse($this->folders->move($uriVariables['id'] ?? '', MediaInput::body($request)));
        }
        $version = null;
        $confirm = false;
        $revision = null;
        $body = null;
        $recursive = false;

        if ($operation instanceof Delete) {
            $version = MediaInput::number($request, 'version');
            $raw = $request->query->getString('confirm');
            $revision = $request->query->getString('contentRevision');

            if (!in_array($raw, ['', 'true', 'false'], true) || ('' !== $revision && 1 !== preg_match('/^[a-f0-9]{64}$/D', $revision))) {
                throw new BadRequestHttpException();
            }
            $confirm = 'true' === $raw;

            if ($request->query->has('preview') || !in_array($request->query->getString('recursive'), ['', 'true', 'false'], true)) {
                throw new BadRequestHttpException();
            }
            $recursive = 'true' === $request->query->getString('recursive');
        } else {
            $body = MediaInput::body($request, $operation instanceof Patch);
        }
        $item = $this->folders->change($uriVariables['id'] ?? null, $body, $version, $confirm, $revision, $recursive, $this->tokens?->getToken()?->getUserIdentifier() ?? 'system');

        return null === $item ? new Response(status: 204) : new JsonResponse($item, isset($uriVariables['id']) ? 200 : 201);
    }
}
