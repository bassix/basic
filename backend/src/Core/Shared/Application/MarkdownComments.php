<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

/** What the reader behind `MarkdownRenderer` makes of the comments in a text (#3091). */
interface MarkdownComments
{
    /** Whether a comment hides text that was never meant as a remark: it has no end, or another one opens before its end. */
    public function hideText(string $markdown): bool;
}
