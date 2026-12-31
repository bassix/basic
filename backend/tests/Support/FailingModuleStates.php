<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Core\Shared\Application\ModuleStates;
use Symfony\Contracts\Service\ResetInterface;

/** The choices of the operator that cannot be read: every access ends in the failure it was built with (#3100). */
final readonly class FailingModuleStates implements ModuleStates, ResetInterface
{
    public function __construct(private \Throwable $failure)
    {
    }

    public function active(string $id): ?bool
    {
        throw $this->failure;
    }

    public function save(string $id, bool $active): void
    {
        throw $this->failure;
    }

    public function reset(): void
    {
    }
}
