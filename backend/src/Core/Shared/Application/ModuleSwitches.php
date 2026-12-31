<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

/** When the operator last switched a module on or off, for a reader whose figures depend on an unbroken time. */
interface ModuleSwitches
{
    /** Null without a stored choice; a choice that changed nothing carries a date before every record. */
    public function lastSwitch(string $id): ?\DateTimeImmutable;
}
