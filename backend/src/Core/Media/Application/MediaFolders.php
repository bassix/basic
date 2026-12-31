<?php

declare(strict_types=1);

namespace App\Core\Media\Application;

interface MediaFolders
{
    /** @return array<string, mixed> */
    public function read(?string $id, string $parent = 'root', string $query = '', string $scope = 'folder', int $page = 1, int $limit = 20): array;

    /** @param array<string, mixed>|null $body
     * @return array<string, mixed>|null */
    public function change(?string $id, ?array $body, ?int $version = null, bool $confirm = false, ?string $revision = null, bool $recursive = false, string $actor = 'system'): ?array;

    /** @return array<string, mixed> */
    public function deletionPreview(string $id, int $version): array;

    /** @param array<string, mixed> $body
     * @return array<string, mixed> */
    public function move(string $id, array $body): array;
}
