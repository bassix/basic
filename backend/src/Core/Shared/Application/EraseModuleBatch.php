<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

use Symfony\Component\DependencyInjection\Attribute\Exclude;

#[Exclude]
final readonly class EraseModuleBatch
{
    /** @param list<array{string, string}> $targets */
    public function __construct(public string $module, public string $actor, public array $targets)
    {
    }
}
