<?php

declare(strict_types=1);

namespace App\Core\Contact\Application;

/** The only staff data Contact may expose: an opaque account id and a safe display label. */
final readonly class ContactStaff
{
    public function __construct(public string $id, public ?string $label)
    {
    }
}
