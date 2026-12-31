<?php

declare(strict_types=1);

namespace App\Core\Media\Application;

interface ImportDocument
{
    /**
     * Stores a document of the allowlist as a ready, private media file and returns its ID. Local regular files only;
     * an upload supplies its claimed extension separately from its temporary path. Throws {@see DocumentRejected},
     * {@see DocumentTooLarge} or {@see DiskReserveReached}; a refusal leaves no asset and no file.
     */
    public function import(string $path, ?string $extension = null, ?string $filename = null, ?string $folderId = null): string;
}
