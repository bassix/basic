<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

final readonly class ArchiveMailIntent
{
    public function __construct(public string $intentId)
    {
    }
}
