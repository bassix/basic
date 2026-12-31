<?php

declare(strict_types=1);

namespace App\Core\Blog\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProcessorInterface;
use App\Core\Blog\Application\PreviewBlog;
use App\Core\Blog\Presentation\Api\Resource\BlogPreview;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Exception\BadRequestHttpException;
use Symfony\Component\HttpKernel\Exception\HttpException;

/** @implements ProcessorInterface<mixed, BlogPreview> */
final readonly class BlogPreviewProcessor implements ProcessorInterface
{
    public function __construct(private PreviewBlog $preview)
    {
    }

    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): BlogPreview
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

        return new BlogPreview(($this->preview)($input));
    }
}
