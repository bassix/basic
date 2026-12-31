<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Core\Content\Application\Blocks\AbstractBlockType;
use App\Core\Content\Domain\BlockField;

/** A stable project schema for Core validation, projection and demo-set tests, independent of removable project code. */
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
                BlockField::markdown('body', 1000),
                BlockField::link('href'),
                BlockField::media('photo'),
                BlockField::plain('categoryLabel', 60),
            ]),
        ];
    }
}
