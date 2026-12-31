<?php

declare(strict_types=1);

namespace App\Core\Blog\Application;

interface BlogPreviewBody
{
    public function toSafeHtml(string $markdown, string $locale): string;
}
