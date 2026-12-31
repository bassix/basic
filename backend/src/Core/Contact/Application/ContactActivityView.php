<?php

declare(strict_types=1);

namespace App\Core\Contact\Application;

/** Positive internal-only DTO. `message` is present for notes, `status` for a status change. */
final readonly class ContactActivityView
{
    public function __construct(
        public string $id,
        public string $kind,
        public ?string $message,
        public ?string $status,
        public ?ContactStaff $author,
        public string $createdAt,
    ) {
    }
}
