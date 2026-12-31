<?php

declare(strict_types=1);

namespace App\Core\Content\Application\Blocks;

use App\Core\Content\Domain\BlockField;

/** A quotation with its author and an optional source link (`/path` or `https://`, R-32-61). */
final class QuoteBlock extends AbstractBlockType
{
    public function name(): string
    {
        return 'quote';
    }

    public function fields(): array
    {
        return [
            BlockField::plain('quote', 600, translated: true, required: true),
            BlockField::plain('author', 100, translated: true),
            BlockField::link('source'),
        ];
    }
}
