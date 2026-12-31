<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Core\Content\Application\Blocks\AbstractBlockType;
use App\Core\Content\Domain\BlockField;

/** A build-out block type for the tests (#1310): a headline, a managed Page to link to and a picture, named `x-pagelink`. */
final class PageBlockType extends AbstractBlockType
{
    public function name(): string
    {
        return 'x-pagelink';
    }

    public function fields(): array
    {
        return [
            BlockField::plain('heading', 80, translated: true, required: true),
            BlockField::page('target'),
            BlockField::media('photo'),
        ];
    }
}
