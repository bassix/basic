<?php

declare(strict_types=1);

namespace App\Core\Blog\Application;

use App\Core\Blog\Domain\TaxonomyType;
use App\Core\Blog\Domain\TermAlias;
use App\Core\Blog\Domain\TermTranslation;

interface TaxonomyRepository
{
    /** @return list<TermTranslation> */
    public function translations(TaxonomyType $kind): array;

    /** @return array<string, int> */
    public function trashedPostCounts(TaxonomyType $kind): array;

    /** @return array<string, int> */
    public function counts(TaxonomyType $kind, ?string $locale = null, ?\DateTimeImmutable $publicAt = null, bool $descendants = false): array;

    /** Published post/tag assignments in one batch, keyed by locale and content id.
     * @param list<string> $contentIds
     *
     * @return array<string, array<string, list<array{id: string, name: string, slug: string}>>>
     */
    public function publicTags(array $contentIds): array;

    /** Direct memberships only; used to confirm and version taxonomy-induced post changes.
     * @return array<string, int> */
    public function members(TaxonomyType $kind, string $id): array;

    /** @param list<string> $ids
     * @return array<string, array<string, int>> */
    public function membersFor(TaxonomyType $kind, array $ids): array;
    public function tree(string $id): ?string;

    public function reassign(TaxonomyType $kind, string $id, ?string $targetId): void;
    public function slugUsed(TaxonomyType $kind, string $locale, string $scope, string $slug, string $exceptId, ?string $deletingId = null): bool;
    public function setParentScope(string $id, string $scope): void;
    public function initialized(): bool;
    public function initialize(): void;
    public function alias(string $locale, string $path, string $sourceType): ?string;
    public function remember(TermAlias $alias): void;
    public function forget(string $locale, string $path, string $sourceType): void;
    public function removeAliases(string $id): void;
    public function redirectAliases(string $source, string $target): void;
}
