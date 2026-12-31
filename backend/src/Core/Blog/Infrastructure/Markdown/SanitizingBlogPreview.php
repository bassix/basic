<?php

declare(strict_types=1);

namespace App\Core\Blog\Infrastructure\Markdown;

use App\Core\Blog\Application\BlogPreviewBody;
use App\Core\Media\Application\MediaPreviews;
use Symfony\Component\Security\Core\Authorization\AuthorizationCheckerInterface;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;

final readonly class SanitizingBlogPreview implements BlogPreviewBody
{
    public function __construct(private SanitizingBlogBody $renderer, private MediaPreviews $media, private AuthorizationCheckerInterface $authorization)
    {
    }

    public function toSafeHtml(string $markdown, string $locale): string
    {
        if (!$this->authorization->isGranted('media.read')) {
            throw new AccessDeniedException();
        }

        return $this->renderer->render($markdown, fn (array $ids): array => $this->media->previewImages($ids, $locale));
    }
}
