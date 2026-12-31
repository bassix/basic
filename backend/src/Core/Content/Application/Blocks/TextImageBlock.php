<?php

declare(strict_types=1);

namespace App\Core\Content\Application\Blocks;

use App\Core\Content\Domain\BlockField;
use Symfony\Component\DependencyInjection\Attribute\Autowire;

/** Markdown text beside one image; the side is a closed choice, not a layout field. */
final class TextImageBlock extends AbstractBlockType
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
        return 'textImage';
    }

    public function fields(): array
    {
        return [
            BlockField::markdown('body', 5000, required: true),
            BlockField::media('media', required: true),
            ...('v4' === $this->model ? [BlockField::media('darkMedia')] : []),
            BlockField::plain('alt', 200, translated: true),
            BlockField::choice('variant', ['right', 'left']),
            BlockField::width(),
        ];
    }
}
