<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Core\Content\Application\Blocks\AbstractBlockType;
use App\Core\Content\Domain\BlockField;

final class SetProjectBlockType extends AbstractBlockType
{
    public function name(): string
    {
        return 'x-set-project';
    }

    public function fields(): array
    {
        return [BlockField::plain('variant', 40), BlockField::plain('heading', 120, translated: true, required: true), BlockField::media('photo')];
    }
}
