<?php

declare(strict_types=1);

namespace App\Core\Media\Application;

interface MediaAdmin
{
    /** @return array<string, mixed> */
    public function read(?string $id, string $query, int $page, int $limit, bool $usages, string $sort = 'date', string $order = 'desc', string $folder = 'root', string $scope = 'folder', ?bool $released = null, bool $trashed = false, ?string $kind = null, ?string $containing = null): array;

    /** @param array<string, mixed> $body
     * @return array<string, mixed> */
    public function bulk(array $body): array;

    /** @param array<string, mixed>|null $patch
     * @return array<string, mixed>|null */
    public function change(string $id, ?array $patch, ?int $version = null, bool $confirm = false, ?string $usageRevision = null, ?string $action = null, string $actor = 'system'): ?array;

    /** Fixture imports own the complete language maps, even on a site offering fewer languages.
     * @param array<string, mixed> $patch
     *
     * @return array<string, mixed>|null */
    public function importFixtureMetadata(string $id, array $patch): ?array;

    /** Move the same key to a staged replacement after the set loader has checked ownership. */
    public function transferFixtureKey(string $oldId, string $newId, string $key): void;

    /** Dashboard numbers from aggregate queries: count, original bytes, assets not released, and the newest uploads.
     * @return array{count: int, trashed: int, bytes: int, notReleased: int, recent: list<array{id: string, filename: ?string, uploadedAt: ?string}>} */
    public function summary(int $recent = 5): array;
}
