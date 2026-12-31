<?php

declare(strict_types=1);

namespace App\Core\Blog\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProcessorInterface;
use App\Core\Blog\Application\PreviewBlocks;
use App\Core\Blog\Presentation\Api\Resource\BlogBlocksPreview;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Exception\BadRequestHttpException;
use Symfony\Component\HttpKernel\Exception\HttpException;
use Symfony\Component\Security\Core\Authentication\Token\Storage\TokenStorageInterface;

/** @implements ProcessorInterface<mixed, BlogBlocksPreview> */
final readonly class BlogBlocksPreviewProcessor implements ProcessorInterface
{
    public function __construct(private PreviewBlocks $preview, private TokenStorageInterface $tokens)
    {
    }

    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): BlogBlocksPreview
    {
        $request = $context['request'] ?? null;

        if (!$request instanceof Request) {
            throw new BadRequestHttpException();
        }
        $raw = $request->getContent();

        if (\strlen($raw) > 2097152) {
            throw new HttpException(413);
        }

        try {
            $input = json_decode($raw, true, 8, \JSON_THROW_ON_ERROR);
        } catch (\JsonException) {
            throw new BadRequestHttpException();
        }

        if (!\is_array($input) || !str_starts_with(ltrim($raw), '{')) {
            throw new BadRequestHttpException();
        }

        return new BlogBlocksPreview(($this->preview)($input, $this->tokens->getToken()?->getUserIdentifier() ?? throw new HttpException(401)));
    }
}
