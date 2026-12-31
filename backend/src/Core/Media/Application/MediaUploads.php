<?php

declare(strict_types=1);

namespace App\Core\Media\Application;

interface MediaUploads
{
    /** @return array<string, mixed> */
    public function upload(string $path, string $extension, string $user, ?string $filename = null, ?string $folderId = null, ?string $duplicateAction = null, ?string $operationId = null, ?string $replaceId = null, ?int $version = null): array;

    /** @return array<string, mixed> */
    public function item(string $id): array;
}
