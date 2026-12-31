<?php

declare(strict_types=1);

namespace App\Core\Blog\Application;

use App\Core\Blog\Domain\Post;
use App\Core\Blog\Domain\PostTranslation;
use App\Core\Blog\Domain\TaxonomyType;
use App\Core\Blog\Domain\Term;
use App\Core\Blog\Domain\TermTranslation;

interface BlogRepository
{
    public function post(string $id): ?Post;

    /** Current locking read inside the caller's writing transaction. */
    public function lockPostVersion(string $id, int $version): bool;

    /** Read the stored flag directly, including inside a long-running worker with cached immutable entities. */
    public function isTrashed(string $id): bool;
    public function term(string $id): ?Term;

    /** Contents vetoed for every public language: trash or outside the visibility period.
     * @return list<string> */
    public function outsidePeriod(\DateTimeImmutable $now): array;

    /** @return list<PostTranslation> */
    public function postTranslations(string $id): array;

    /** @return list<TermTranslation> */
    public function termTranslations(string $id): array;

    /** Non-null publicAt scopes both rows and counts to published content of kind post.
     * @return list<Post> */
    public function posts(?\DateTimeImmutable $publicAt, ?string $locale, ?string $category, int $offset, int $limit): array;
    public function countPosts(?\DateTimeImmutable $publicAt, ?string $locale, ?string $category): int;

    /** @return array{items: list<Post>, total: int} */
    public function search(PostQuery $query): array;

    /** Admin content index source: newest change first, or publication instant in `$publicationDirection` (missing dates last, descending IDs), at most `$limit` rows (callers ask for one more than they show to detect truncation).
     * `$search` is the text as typed; it is matched case-insensitively in the database over title, teaser and body of every language.
     *
     * `$kind`, `$tag` and `$excludeIds` (null: no filter) narrow the rows before the limit applies.
     *
     * @param list<string>|null $excludeIds
     *
     * @return list<Post> */
    public function index(string $search, ?string $status, ?string $language, \DateTimeImmutable $now, int $limit, ?string $kind = null, ?array $excludeIds = null, ?string $tag = null, ?string $publicationDirection = null): array;

    /** Language rows (locale, title, slug) per post id, without bodies.
     * @param list<string> $ids
     *
     * @return array<string, list<array{locale: string, title: string, slug: string}>> */
    public function languagesOf(array $ids): array;

    /** Scalar sort metadata only; no entities, translations or snapshots are hydrated.
     * @param list<string> $ids
     *
     * @return array<string, ?\DateTimeImmutable>
     */
    public function publicationDates(array $ids): array;

    /** @return list<Term> */
    public function terms(TaxonomyType $kind = TaxonomyType::Category): array;
    public function translation(string $locale, string $slug): ?PostTranslation;
    public function slugUsed(string $kind, string $locale, string $slug, string $exceptId): bool;

    /** @param list<PostTranslation> $translations */
    public function savePost(Post $post, array $translations, ?int $expectedVersion = null): void;

    /** @param list<TermTranslation> $translations */
    public function saveTerm(Term $term, array $translations): void;

    /** Updates only lifecycle columns using the current version, retaining every related row. */
    public function trash(Post $post, bool $trashed, \DateTimeImmutable $now): void;
    public function deletePost(string $id): void;

    /** Change only lifecycle state, retaining translations, membership and tree identity. */
    public function trashTerm(string $id, bool $trashed): void;
    public function deleteTerm(string $id): void;
    public function termInUse(string $id): bool;
}
