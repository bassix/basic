<?php

declare(strict_types=1);

namespace App\Core\Content\Application\Blocks;

use App\Core\Content\Domain\BlockField;

/** A call to action: a heading, a short text and one button with a link (`/path` or `https://`, R-32-61). */
final class CtaBlock extends AbstractBlockType
{
    public function name(): string
    {
        return 'cta';
    }

    public function fields(): array
    {
        return [
            BlockField::plain('heading', 120, translated: true, required: true),
            BlockField::markdown('text', 400),
            BlockField::plain('label', 40, translated: true, required: true),
            BlockField::link('href', translated: true, required: true),
            BlockField::choice('variant', ['primary', 'secondary']),
        ];
    }
}
