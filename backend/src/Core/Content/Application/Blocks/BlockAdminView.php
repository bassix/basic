<?php

declare(strict_types=1);

namespace App\Core\Content\Application\Blocks;

use App\Core\Content\Domain\Block;

/** The blocks of a content row as the admin reads them: the stored model, upgraded to the current schema version, with `unavailable` marking a block this code cannot handle (R-32-05). */
final readonly class BlockAdminView
{
    public function __construct(private BlockStore $store, private BlockCatalog $catalog, private BlockValidator $validator)
    {
    }

    /** @return list<array<string, mixed>> */
    public function forContent(string $contentId): array
    {
        $rows = [];

        foreach ($this->store->find($contentId) as $block) {
            $type = $this->catalog->get($block->type);
            $unavailable = $this->validator->unavailable($block);

            if ($type instanceof BlockType && !$unavailable && $block->version < $type->version()) {
                $data = $type->upgrade($block->version, ['shared' => $block->shared, 'translations' => $block->texts]);
                $block = new Block($block->id, $block->type, $type->version(), $data['shared'], $data['translations'], $block->omittedIn, $block->visibleFrom, $block->visibleUntil);
            }
            $rows[] = [...$block->toArray(), 'unavailable' => $unavailable];
        }

        return $rows;
    }
}
