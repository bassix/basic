<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

/** Current comment preferences; missing settings fail closed for notifications. */
interface CommentRulesReader
{
    public function __invoke(): ?CommentRules;
}
