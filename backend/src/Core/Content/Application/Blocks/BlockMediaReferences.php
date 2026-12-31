<?php

declare(strict_types=1);

namespace App\Core\Content\Application\Blocks;

/** Existing block storage remains shared until N7; consumers project only their own content identities. */
interface BlockMediaReferences
{
    /** @return list<string> */
    public function contentIds(string $assetId): array;
}
