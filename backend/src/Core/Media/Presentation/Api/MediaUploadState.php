<?php

declare(strict_types=1);

namespace App\Core\Media\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProcessorInterface;
use App\Core\Media\Application\MediaDuplicate;
use App\Core\Media\Application\MediaSearchText;
use App\Core\Media\Application\MediaUploads;
use App\Core\Media\Presentation\Api\Resource\MediaItem;
use Symfony\Component\HttpFoundation\File\UploadedFile;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Exception\HttpException;
use Symfony\Component\Security\Core\Authentication\Token\Storage\TokenStorageInterface;

/**
 * @implements ProcessorInterface<mixed, JsonResponse>
 */
final readonly class MediaUploadState implements ProcessorInterface
{
    public function __construct(private MediaUploads $uploads, private TokenStorageInterface $tokens)
    {
    }

    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): JsonResponse
    {
        $request = $context['request'] ?? null;
        $user = $this->tokens->getToken()?->getUserIdentifier();

        if (!$request instanceof Request || null === $user) {
            throw new HttpException(403);
        }
        $file = $request->files->get('file');

        if (!$file instanceof UploadedFile || 1 !== \count($request->files->all())) {
            throw new HttpException(422);
        }

        if (\in_array($file->getError(), [UPLOAD_ERR_INI_SIZE, UPLOAD_ERR_FORM_SIZE], true)) {
            throw new HttpException(413);
        }

        if (!$file->isValid()) {
            throw new HttpException(422);
        }

        $version = $request->request->has('version') ? filter_var($request->request->getString('version'), FILTER_VALIDATE_INT, ['options' => ['min_range' => 1]]) : null;

        if (false === $version) {
            throw new HttpException(422);
        }

        try {
            $item = new MediaItem(...$this->uploads->upload($file->getPathname(), strtolower(MediaSearchText::extension($file->getClientOriginalName())), $user, $file->getClientOriginalName(), $request->request->has('folderId') ? $request->request->getString('folderId') : null, $request->request->has('duplicateAction') ? $request->request->getString('duplicateAction') : null, $request->request->has('operationId') ? $request->request->getString('operationId') : null, $request->request->has('replaceId') ? $request->request->getString('replaceId') : null, $version));
        } catch (MediaDuplicate $duplicate) {
            return new JsonResponse(['type' => 'about:blank', 'title' => 'File already exists', 'status' => 409, 'code' => 'media_duplicate', 'duplicate' => $duplicate->candidate], 409, ['Content-Type' => 'application/problem+json', 'Cache-Control' => 'no-store']);
        }

        return new JsonResponse($item, 202, ['Location' => '/api/admin/media/' . $item->id, 'Cache-Control' => 'no-store']);
    }
}
