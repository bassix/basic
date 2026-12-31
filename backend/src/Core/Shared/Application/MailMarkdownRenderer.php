<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

/** Markdown to sanitized HTML for e-mail (the `mail` profile of R-30-31): the content profile without buttons, images or classes. */
interface MailMarkdownRenderer
{
    /** @param array<string,string>|null $documents public document addresses for a campaign */
    public function toSafeHtml(string $markdown, ?array $documents = null): string;

    /** @return array{ids:list<string>,unread:bool} */
    public function htmlDocuments(string $markdown, int $labelLimit): array;

    /** @return list<string> the targets of every link and image the text holds as Markdown reads it; none inside code */
    public function targets(string $markdown): array;
}
