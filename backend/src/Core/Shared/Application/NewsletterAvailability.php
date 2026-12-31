<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

/** Whether newsletter forms and their legal notice can be offered. */
interface NewsletterAvailability
{
    public function canSend(): bool;
}
