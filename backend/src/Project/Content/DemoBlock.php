<?php

declare(strict_types=1);

namespace App\Project\Content;

use App\Core\Content\Application\Blocks\AbstractBlockType;
use App\Core\Content\Domain\BlockField;

/**
 * The example of a build-out block type (R-32-04, docs/extension-points.md "Block types"): a heading, an intro, an
 * optional link and document and up to six cards with a title, a link and a picture. It is named `x-demo`, shows in the
 * style guide and is the pattern to copy for a project type (`x-hero`, `x-tiles`); delete it when the project has its own.
 */
final class DemoBlock extends AbstractBlockType
{
    public function name(): string
    {
        return 'x-demo';
    }

    public function fields(): array
    {
        return [
            BlockField::plain('heading', 80, translated: true, required: true),
            BlockField::markdown('intro', 500),
            BlockField::link('more'),
            BlockField::document('flyer'),
            BlockField::choice('variant', ['light', 'dark']),
            BlockField::width(),
            BlockField::plain('motion', 8),
            BlockField::items('categories', 6, [BlockField::plain('name', 24)], translated: false),
            BlockField::items('cards', 6, [
                BlockField::plain('title', 60, required: true),
                BlockField::link('href'),
                BlockField::media('photo'),
                BlockField::plain('categoryLabel', 60),
            ]),
        ];
    }
}
