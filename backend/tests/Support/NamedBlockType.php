<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Core\Content\Application\Blocks\AbstractBlockType;

/** A block type with any name, to prove the naming rule of the catalog. */
final class NamedBlockType extends AbstractBlockType
{
    public function __construct(private readonly string $name)
    {
    }

    public function name(): string
    {
        return $this->name;
    }

    public function fields(): array
    {
        return [];
    }
}
