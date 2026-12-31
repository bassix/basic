<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

use App\Core\Shared\Application\NotificationRequest;

/**
 * Bulk mail content (R-30-31), supplied by the owning context at build time so a campaign body is
 * stored once and not copied into every intent. The html is sanitized and already contains the recipient's own links.
 * The builder prints it as is: it is the only raw HTML a mail template ever receives.
 */
interface BulkMailContent
{
    /**
     * @return array{subject: string, preheader: string, html: string, text: string}
     *
     * @throws \InvalidArgumentException when the request names no content (a deleted campaign): the mail is not sent
     */
    public function resolve(NotificationRequest $request): array;
}
