<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

interface ModuleDeletionActor
{
    public function id(): string;

    public function confirmPassword(#[\SensitiveParameter] mixed $password, string $client): void;
}
