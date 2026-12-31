<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

/** A customer mutation's expected revision, checked again under the account lock. */
final readonly class CustomerWrite
{
    public function __construct(public string $action, public int $version, public bool $fresh = true)
    {
    }
}
