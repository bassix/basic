<?php

declare(strict_types=1);

namespace App\Core\Media\Application;

interface ImportImage
{
    /** Local regular files only; an upload supplies its claimed extension separately from its temporary path. */
    public function import(string $path, ?string $extension = null, ?string $filename = null, ?string $folderId = null, ?string $origin = null): string;
}
