<?php

declare(strict_types=1);

namespace App\Core\Content\Application\Blocks;

/** Base of the types whose schema has not changed yet: version 1 and an upgrade that keeps the data. */
abstract class AbstractBlockType implements BlockType
{
    public function version(): int
    {
        return 1;
    }

    public function upgrade(int $fromVersion, array $data): array
    {
        return $data;
    }
}
