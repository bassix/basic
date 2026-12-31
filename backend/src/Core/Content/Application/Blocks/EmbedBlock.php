<?php

declare(strict_types=1);

namespace App\Core\Content\Application\Blocks;

use App\Core\Content\Domain\BlockField;

/** A video of an allowlisted provider (`BlockEmbed`) in a sandboxed frame. The title names the frame for assistive technology; no other address is accepted (R-32-60). */
final class EmbedBlock extends AbstractBlockType
{
    public function name(): string
    {
        return 'embed';
    }

    public function fields(): array
    {
        return [
            BlockField::embed('url', required: true),
            BlockField::plain('title', 120, translated: true, required: true),
            BlockField::plain('caption', 300, translated: true),
            BlockField::choice('variant', ['wide', 'standard']),
        ];
    }
}
