<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

use App\Core\Shared\Application\NotificationRequest;

/** Read-only common renderer for protected previews and actual sends. */
interface MailContentRenderer
{
    /** @return array{subject: string, html: string, text: string} */
    public function render(NotificationRequest $request): array;
}
