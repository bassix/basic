<?php

declare(strict_types=1);

namespace App\Core\Identity\Application\Area;

/** One page of the live devices of an account, the device of the asking session first. */
final readonly class AreaDevicePage
{
    /** @param list<AreaDevice> $items */
    public function __construct(public array $items, public int $total, public int $page, public int $pages)
    {
    }
}
