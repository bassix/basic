<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

/** Published boundary to the existing editorial content implementation. */
interface PageContent
{
    /** Called under the route catalog fence before removing a placement. */
    public function assertPlacementVersion(string $id, int $version): void;

    /** @return array<string, mixed> */
    public function admin(string $id): array;

    /** @return array<string, mixed>|null */
    public function published(string $id, string $locale, bool $body = true): ?array;

    /** Sort metadata only, without publication, block, media or taxonomy projection. Callers must first restrict IDs to public routes.
     * @param list<string> $ids
     *
     * @return array<string, ?\DateTimeImmutable> content id -> publication instant (null for undated Pages)
     */
    public function publicationDates(array $ids): array;

    /** @param list<string> $contentIds
     * @return array<string, array<string, list<array{id: string, name: string, slug: string}>>>
     */
    public function tags(array $contentIds): array;

    /** A fixed locale keeps a renamed address in its language; null permits the existing merge fallback.
     * @return array{id: string, locale: ?string}|null */
    public function tagAlias(string $locale, string $slug): ?array;

    /** @return list<string> */
    public function available(string $id, bool $indexable = false): array;

    /** Content rows for the admin index (newest change first, or publication instant in `$publicationDirection` with missing dates last and descending IDs, before the cap; `truncated` is true when more rows matched than are returned); every language is searched for the needle. `$kind`, `$tag` and `$excludeIds` (the placed content) are applied in the query, before the cap.
     * @param list<string>|null $excludeIds
     *
     * @return array{rows: list<array{id: string, kind: string, status: string, trashed: bool, publicationState: string, overdue: bool, publishedAt: ?string, visibleFrom: ?string, visibleUntil: ?string, changedAt: ?string, languages: list<array{locale: string, title: string, slug: string}>}>, truncated: bool} */
    public function index(string $search, ?string $status, ?string $language, ?string $kind = null, ?array $excludeIds = null, ?string $tag = null, ?string $publicationDirection = null): array;

    /** One index row by content id, or null when unknown.
     * @return array<string, mixed>|null */
    public function row(string $id): ?array;

    /** @param array<array-key, mixed> $body */
    public function save(?string $id, array $body): string;
    public function copy(string $id): string;
}
