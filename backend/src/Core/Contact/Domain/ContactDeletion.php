<?php

declare(strict_types=1);

namespace App\Core\Contact\Domain;

/** Database tombstone for a request deletion; the private external journal survives older DB restores. */
final readonly class ContactDeletion
{
    public function __construct(public string $id, public \DateTimeImmutable $deletedAt)
    {
    }
}
