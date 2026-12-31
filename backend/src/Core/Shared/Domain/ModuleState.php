<?php

declare(strict_types=1);

namespace App\Core\Shared\Domain;

final readonly class ModuleState
{
    public function __construct(public string $moduleId, public bool $active, public \DateTimeImmutable $updatedAt, public ?bool $fragmentConfirmed = null)
    {
    }
}
