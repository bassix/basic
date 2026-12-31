<?php

declare(strict_types=1);

namespace App\Core\Content\Application\Blocks;

interface BlockMarkdown
{
    public function toSafeHtml(string $markdown, string $locale): string;

    /** @return list<string> */
    public function imageIds(string $markdown): array;

    /** @return list<string> the documents the rendered text links by id, in lower case; none for an example inside code */
    public function documentIds(string $markdown): array;

    /**
     * How the parser reads a text: the targets of its links, those of reference definitions too, and what it shows as
     * code.
     *
     * @return array{targets: list<string>, code: string}
     */
    public function linksAndCode(string $markdown): array;
}
