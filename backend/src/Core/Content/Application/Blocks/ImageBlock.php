<?php

declare(strict_types=1);

namespace App\Core\Content\Application\Blocks;

use App\Core\Content\Domain\BlockField;
use Symfony\Component\DependencyInjection\Attribute\Autowire;

/** One image of the media library with an optional alt override and caption (R-32-02). `variant` is a closed choice, not a layout. */
final class ImageBlock extends AbstractBlockType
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
        return 'image';
    }

    public function fields(): array
    {
        return [
            BlockField::media('media', required: true),
            ...('v4' === $this->model ? [BlockField::media('darkMedia')] : []),
            BlockField::plain('alt', 200, translated: true),
            BlockField::plain('caption', 300, translated: true),
            BlockField::choice('variant', ['full', 'measure']),
        ];
    }
}
