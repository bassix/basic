<?php

declare(strict_types=1);

namespace App\Core\Content\Application\Blocks;

interface BlockVisibility
{
    public function hidesBlocks(string $contentId): bool;
}
