<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

/** Markdown to sanitized HTML (R-95-06). The result may be put into a response without further escaping. */
interface MarkdownRenderer
{
    public function toSafeHtml(string $markdown): string;
}
