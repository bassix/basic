<?php

declare(strict_types=1);

namespace App\Core\Blog\Application;

use App\Core\Blog\Domain\BlogContent;
use App\Core\Blog\Domain\TaxonomyType;
use App\Core\Blog\Domain\Term;
use App\Core\Blog\Domain\TermTranslation;
use Symfony\Component\Uid\Uuid;

/**
 * Tags typed in the editor are created together with the content save: unknown names are validated up front, matched
 * to existing tags by their normalised name (so a repeated save never duplicates) and persisted by the caller inside
 * the content transaction. The caller holds the write lock of the taxonomy and the content.
 */
final readonly class CreateTags
{
    public const int NAME_LIMIT = 100;
    private const string NAME_PATTERN = '/^[\p{L}\p{N}][\p{L}\p{N}\p{M} ._&+#\/\'-]*$/u';

    public function __construct(private TaxonomyRepository $taxonomy, private TaxonomySlugs $slugs, private BlogRepository $blog)
    {
    }

    /**
     * Validate bounds and charset before any lookup or write; returns the distinct normalised names.
     *
     * @return list<string>
     */
    public function names(mixed $raw, int $room): array
    {
        if (!\is_array($raw) || !array_is_list($raw) || \count($raw) > $room) {
            throw new \InvalidArgumentException('Invalid new tags.');
        }
        $names = [];

        foreach ($raw as $value) {
            if (!\is_string($value)) {
                throw new \InvalidArgumentException('Invalid new tag.');
            }
            // Control characters are rejected before whitespace is folded, so a pasted line break is an error, not a space.
            BlogContent::text($value, self::NAME_LIMIT * 2, false);
            $name = trim((string) preg_replace('/\s+/u', ' ', $value));
            BlogContent::text($name, self::NAME_LIMIT);

            if (1 !== preg_match(self::NAME_PATTERN, $name)) {
                throw new \InvalidArgumentException('Invalid new tag.');
            }
            $names[TagNames::key($name)] ??= $name;
        }

        return array_values($names);
    }

    /**
     * Resolve each name to an existing tag or a new one.
     *
     * @param list<string> $names
     *
     * @return array{ids: list<string>, created: list<array{term: Term, rows: list<TermTranslation>}>}
     */
    public function plan(array $names): array
    {
        // Most saves type no new tag: then no tag is read at all.
        if ([] === $names) {
            return ['ids' => [], 'created' => []];
        }
        $known = [];

        foreach ($this->taxonomy->translations(TaxonomyType::Tag) as $row) {
            $known[TagNames::key($row->name)] ??= $row->termId;
        }
        $ids = [];
        $terms = [];
        $rows = [];

        foreach ($names as $name) {
            $existing = $known[TagNames::key($name)] ?? null;

            if (null !== $existing) {
                if (true === $this->blog->term($existing)?->trashed) {
                    throw new \App\Core\Shared\Application\Rejected(\App\Core\Shared\Application\Rejection::Validation, violations: [['field' => 'newTags', 'code' => 'trash']]);
                }
                $ids[] = $existing;

                continue;
            }
            $id = Uuid::v7()->toRfc4122();
            $known[TagNames::key($name)] = $id;

            foreach (BlogContent::LOCALES as $locale) {
                $rows[] = new TermTranslation(Uuid::v7()->toRfc4122(), $id, $locale, $name, TagNames::slug($name, $locale), TaxonomyType::Tag);
            }
            $terms[] = new Term($id, kind: TaxonomyType::Tag);
            $ids[] = $id;
        }

        // Resolve the whole batch so new tags also reserve their slugs for one another.
        $translations = [];

        foreach ($this->slugs->resolve($rows)['rows'] as $row) {
            $translations[$row->termId][] = $row;
        }
        $created = array_map(static fn (Term $term): array => ['term' => $term, 'rows' => $translations[$term->id]], $terms);

        return ['ids' => $ids, 'created' => $created];
    }
}
