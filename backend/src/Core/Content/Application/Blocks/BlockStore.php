<?php

declare(strict_types=1);

namespace App\Core\Content\Application\Blocks;

use App\Core\Content\Domain\Block;

/** Persistence port of the blocks of a content row (R-32-11). */
interface BlockStore
{
    /** The blocks in order, with their stored schema versions.
     * @return list<Block> */
    public function find(string $contentId): array;

    /** The content row that owns the block id, or null for an unused id. */
    public function owner(string $blockId): ?string;

    /** Replaces all blocks of the content in the current transaction.
     * @param list<Block> $blocks
     * @param list<string|null> $sourceIds Original IDs in order. Only blocks added locally during a section edit have null. */
    public function replace(string $contentId, array $blocks, ?string $copyOf = null, array $sourceIds = []): void;
}
