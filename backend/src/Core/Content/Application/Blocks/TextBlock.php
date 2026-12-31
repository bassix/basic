<?php

declare(strict_types=1);

namespace App\Core\Content\Application\Blocks;

use App\Core\Content\Domain\BlockField;

/** Markdown text (R-32-02), rendered by the Markdown pipeline and sanitiser of the blog. */
final class TextBlock extends AbstractBlockType
{
    public function name(): string
    {
        return 'text';
    }

    public function fields(): array
    {
        return [BlockField::markdown('body', 20000, required: true), BlockField::width()];
    }
}
