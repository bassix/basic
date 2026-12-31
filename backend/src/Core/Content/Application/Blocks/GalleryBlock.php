<?php

declare(strict_types=1);

namespace App\Core\Content\Application\Blocks;

use App\Core\Content\Domain\BlockField;
use Symfony\Component\DependencyInjection\Attribute\Autowire;

/** Two to 24 images of the media library, the same in every language and in the same order; each language has its own alt text and caption per image (R-32-02, R-32-10). An image that is no longer public, or has no alt text in the language, is left out, and fewer than two make the gallery not public in that language. */
final class GalleryBlock extends AbstractBlockType
{
    public function __construct(#[Autowire('%app.content_model%')] private readonly string $model = 'v3')
    {
    }

    public function version(): int
    {
        return 'v4' === $this->model ? 2 : 1;
    }

    public function name(): string
    {
        return 'gallery';
    }

    public function fields(): array
    {
        return [
            BlockField::items('images', 24, [
                BlockField::media('media', required: true),
                ...('v4' === $this->model ? [BlockField::media('darkMedia')] : []),
                BlockField::plain('alt', 300, translated: true, required: true),
                BlockField::plain('caption', 300, translated: true),
            ], translated: false, required: true, min: 2),
            BlockField::choice('variant', ['grid', 'strip']),
            BlockField::width(),
        ];
    }
}
