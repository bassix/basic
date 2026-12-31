<?php

declare(strict_types=1);

namespace App\Core\Site\Domain;

class GreetingNameEntry
{
    public function __construct(public readonly string $id, public GreetingName $name)
    {
    }
}
