<?php

declare(strict_types=1);

namespace App\Core\Blog\Application;

use App\Core\Blog\Domain\BlogContent;
use App\Core\Blog\Domain\TaxonomyType;
use App\Core\Blog\Domain\Term;
use App\Core\Blog\Domain\TermAlias;
use App\Core\Blog\Domain\TermTranslation;
use App\Core\Media\Application\MediaWriteLock;
use App\Core\Shared\Application\LocalizedValues;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\Transaction;
use App\Core\Shared\Application\Trees;
use App\Core\Shared\Domain\TreeChildPolicy;
use App\Core\Shared\Domain\TreePosition;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\Uid\Uuid;

/** The API action gate authorizes callers; all content, memberships and tree changes commit together. */
final readonly class WriteTaxonomy
{
    public function __construct(private BlogRepository $blog, private TaxonomyRepository $taxonomy, private ReadTaxonomy $read, private TaxonomySlugs $slugs, private Trees $trees, private Transaction $transaction, private MediaWriteLock $lock, private LocalizedValues $localized = new LocalizedValues())
    {
    }

    /** @param array<array-key, mixed> $body */
    public function save(string $collection, ?string $id, array $body, ?string $root = null): string
    {
        $kind = $this->read->kind($collection);
        $existing = null !== $id;
        $id ??= Uuid::v7()->toRfc4122();

        try {
            BlogContent::uuid($id);
        } catch (\InvalidArgumentException) {
            throw new NotFoundHttpException();
        }

        if (null !== $root) {
            if (TaxonomyType::Category !== $kind) {
                throw new Rejected(Rejection::InvalidRequest);
            }
            $this->read->requireRoot($root);
        }
        $key = TaxonomyType::Category === $kind && $existing ? $this->read->rootOf($id) : ($root ?? Term::TREE);

        if (null !== $root && $root !== $key) {
            throw new Rejected(Rejection::InvalidRequest);
        }

        return $this->run($kind, function () use ($collection, $kind, $id, $existing, $body, $key): string {
            $category = TaxonomyType::Category === $kind;
            $this->members($body, $category ? ['translations', 'parentId', 'sortOrder', 'confirmSlugChanges'] : ['translations', 'confirmSlugChanges']);
            $previous = $existing ? $this->read->admin($collection, $id, $category ? $key : null) : null;

            if (true === ($previous['trashed'] ?? false)) {
                throw new Rejected(Rejection::StateConflict, violations: [['field' => 'taxonomy', 'code' => 'trash']]);
            }
            $parentId = $category ? (\array_key_exists('parentId', $body) ? $this->nullableId($body, 'parentId') : ($previous['parentId'] ?? null)) : null;
            $this->target($parentId, TaxonomyType::Category, root: $key);
            $before = $category ? $this->read->paths() : [];
            $input = $body['translations'] ?? null;

            if (!\is_array($input) || !array_is_list($input) || [] === $input || \count($input) > 7) {
                throw new \InvalidArgumentException('Invalid translations.');
            }
            [$input, $kept] = $this->localized->rows($existing ? $this->blog->termTranslations($id) : [], $input, ['name', 'slug']);
            $rows = $this->rows($id, $input, $kind, $parentId ?? 'root');

            foreach ($kept as $row) {
                $rows[] = new TermTranslation($row->id, $id, $row->locale, $row->name, $row->slug, $kind, $parentId ?? 'root');
            }

            if ([] === $rows) {
                throw new \InvalidArgumentException('Invalid translations.');
            }

            $plan = $this->slugs->resolve($rows);

            if (!$category) {
                $this->uniqueNames($id, $rows);
            }
            $this->confirmSlugs($body, $plan['changes']);
            $order = $body['sortOrder'] ?? null;

            if (\array_key_exists('sortOrder', $body) && (!\is_int($order) || $order < 0 || $order > 32767)) {
                throw new \InvalidArgumentException('Invalid category order.');
            }

            if ($category) {
                $live = [];

                foreach ($this->blog->terms(TaxonomyType::Category) as $term) {
                    if (!$term->trashed) {
                        $live[$term->id] = true;
                    }
                }
                $siblings = array_values(array_filter($this->trees->nodes($key), static fn (TreePosition $node): bool => $node->parentId === $parentId && $node->id !== $id && isset($live[$node->id])));
                $index = $order ?? (null !== $previous && $parentId === $previous['parentId'] ? $previous['sortOrder'] : \count($siblings));
                $anchor = $siblings[$index]->id ?? null;

                if ($existing) {
                    $this->rememberFlat($id);

                    if ($parentId !== ($previous['parentId'] ?? null) || (null !== $order && $order !== ($previous['sortOrder'] ?? null))) {
                        $this->trees->moveSubtree($key, $id, $parentId, $anchor);
                    }
                } else {
                    $this->trees->insertChild($key, $id, $parentId, $anchor);
                }
                $position = $this->trees->subtree($key, $id)[0];
                $order = $position->sortOrder;
                $this->taxonomy->initialize();
            } elseif ($existing) {
                foreach ($this->blog->termTranslations($id) as $row) {
                    if (!array_any($plan['rows'], static fn (TermTranslation $next): bool => $next->locale === $row->locale && $next->slug === $row->slug)) {
                        $this->taxonomy->forget($row->locale, $row->slug, 'tag');
                        $this->taxonomy->remember(new TermAlias($id, $row->locale, $row->slug, 'slug'));
                    }
                }
            }
            $this->blog->saveTerm(new Term($id, $order ?? 0, $kind), $plan['rows']);

            if ($category) {
                $this->rememberPaths($before);
            }

            return $id;
        }, $key);
    }

    /** @param array<array-key, mixed> $options */
    public function delete(string $collection, string $id, array $options, ?string $root = null): void
    {
        $kind = $this->read->kind($collection);

        if (null !== $root) {
            if (TaxonomyType::Category !== $kind) {
                throw new Rejected(Rejection::InvalidRequest);
            }
            $this->read->requireRoot($root);
        }
        $key = TaxonomyType::Category === $kind ? $this->read->rootOf($id) : Term::TREE;

        if (null !== $root && $root !== $key) {
            throw new Rejected(Rejection::InvalidRequest);
        }
        $this->run($kind, function () use ($collection, $kind, $id, $options, $key): void {
            $category = TaxonomyType::Category === $kind;
            $this->members($options, $category ? ['confirm', 'usageRevision', 'reassignTo', 'childPolicy', 'childParentId', 'confirmSlugChanges'] : ['confirm', 'usageRevision', 'reassignTo']);
            $current = $this->read->admin($collection, $id, $category ? $key : null);

            if (!$current['trashed']) {
                throw new Rejected(Rejection::StateConflict);
            }
            $this->confirmation($current, $options, Term::DEFAULT_ID === $id || 0 < $current['postCount'] || 0 < $current['childCount']);
            $target = $this->nullableId($options, 'reassignTo');
            $this->target($target, $kind, $id);
            $before = $category ? $this->read->paths() : [];
            $policy = match ($options['childPolicy'] ?? 'move_up') {
                'move_up'  => TreeChildPolicy::MoveUp,
                'reassign' => TreeChildPolicy::Reassign,
                default    => throw new \InvalidArgumentException('Invalid child policy.'),
            };
            $parent = TreeChildPolicy::MoveUp === $policy ? $current['parentId'] : $this->nullableId($options, 'childParentId');

            // Move-up uses the stored parent, which can itself be in Trash after a root clear.
            if (TreeChildPolicy::Reassign === $policy) {
                $this->target($parent, TaxonomyType::Category, $id, $key);
            }
            $children = $category ? array_values(array_filter($this->trees->nodes($key), static fn (TreePosition $node): bool => $node->parentId === $id)) : [];
            $rows = [];

            if ($category && [] !== $children && TreeChildPolicy::Reassign === $policy && !\array_key_exists('childParentId', $options)) {
                throw new \InvalidArgumentException('Choose the children destination explicitly.');
            }

            foreach ($children as $child) {
                foreach ($this->blog->termTranslations($child->id) as $row) {
                    $rows[] = new TermTranslation($row->id, $row->termId, $row->locale, $row->name, $row->slug, TaxonomyType::Category, $parent ?? 'root');
                }
            }
            $plan = $this->slugs->resolve($rows, $id);
            $this->confirmSlugs($options, $plan['changes']);

            if (!$category) {
                $translations = $this->blog->termTranslations($id);

                foreach ($translations as $row) {
                    if ($this->localized->editable($row->locale)) {
                        continue;
                    }

                    foreach (['tag', 'slug'] as $source) {
                        $owner = $this->taxonomy->alias($row->locale, $row->slug, $source);

                        if (null !== $owner && $owner !== $id) {
                            throw new Rejected(Rejection::NameConflict, members: ['locale' => $row->locale, 'pageId' => $owner]);
                        }
                    }
                }

                foreach ($translations as $row) {
                    $this->taxonomy->forget($row->locale, $row->slug, 'tag');
                    $this->taxonomy->forget($row->locale, $row->slug, 'slug');
                }
            }

            $this->taxonomy->removeAliases($id);
            $this->taxonomy->reassign($kind, $id, $target);
            $this->blog->deleteTerm($id);

            if ($category) {
                $this->trees->delete($key, $id, $policy, $parent);

                foreach ($children as $child) {
                    $translations = array_values(array_filter($plan['rows'], static fn (TermTranslation $row): bool => $row->termId === $child->id));
                    $position = $this->trees->subtree($key, $child->id)[0];
                    $this->blog->saveTerm(new Term($child->id, $position->sortOrder, trashed: ($this->blog->term($child->id) ?? throw new Rejected(Rejection::StoreUnavailable))->trashed), $translations);
                }
                $this->taxonomy->initialize();
                $this->rememberPaths($before);
            }
        }, $key);
    }

    /** Retain identity, translations and assignments; only explicit purge removes them.
     * @param array<array-key,mixed> $options */
    public function trash(string $collection, string $id, bool $trashed, array $options, ?string $root = null): void
    {
        $kind = $this->read->kind($collection);
        $key = TaxonomyType::Category === $kind ? $this->read->rootOf($id) : Term::TREE;

        if (null !== $root && (TaxonomyType::Category !== $kind || $root !== $key)) {
            throw new Rejected(Rejection::InvalidRequest);
        }
        $this->run($kind, function () use ($collection, $id, $trashed, $options, $kind, $key): void {
            $this->members($options, ['confirm', 'usageRevision', 'childPolicy', 'childParentId', 'confirmSlugChanges']);
            $current = $this->read->admin($collection, $id, TaxonomyType::Category === $kind ? $key : null);

            if ($current['trashed'] === $trashed) {
                throw new Rejected(Rejection::StateConflict);
            }
            $this->confirmation($current, $options, true);
            $before = TaxonomyType::Category === $kind ? $this->read->paths() : [];

            if (TaxonomyType::Category === $kind) {
                if ($trashed) {
                    $policy = match ($options['childPolicy'] ?? 'move_up') {
                        'move_up'  => TreeChildPolicy::MoveUp,
                        'reassign' => TreeChildPolicy::Reassign,
                        default    => throw new \InvalidArgumentException('Invalid child policy.'),
                    };
                    $parent = TreeChildPolicy::MoveUp === $policy ? $current['parentId'] : $this->nullableId($options, 'childParentId');

                    if (TreeChildPolicy::Reassign === $policy && !array_key_exists('childParentId', $options)) {
                        throw new \InvalidArgumentException('Choose the children destination explicitly.');
                    }
                    $this->target($parent, $kind, $id, $key);
                    $children = array_values(array_filter($this->trees->nodes($key), static fn (TreePosition $node): bool => $node->parentId === $id));
                    $rows = [];

                    foreach ($children as $child) {
                        foreach ($this->blog->termTranslations($child->id) as $row) {
                            $rows[] = new TermTranslation($row->id, $row->termId, $row->locale, $row->name, $row->slug, $kind, $parent ?? 'root');
                        }
                    }
                    $plan = $this->slugs->resolve($rows);
                    $this->confirmSlugs($options, $plan['changes']);

                    foreach ($children as $child) {
                        $hidden = ($this->blog->term($child->id) ?? throw new Rejected(Rejection::StoreUnavailable))->trashed;
                        $this->trees->moveSubtree($key, $child->id, $parent);
                        $position = $this->trees->subtree($key, $child->id)[0];
                        $this->blog->saveTerm(new Term($child->id, $position->sortOrder, trashed: $hidden), array_values(array_filter($plan['rows'], static fn (TermTranslation $row): bool => $row->termId === $child->id)));
                    }
                } else {
                    $parent = $current['parentId'];

                    if (null !== $parent && (!$this->blog->term($parent) instanceof Term || $this->blog->term($parent)->trashed)) {
                        $rows = array_map(static fn (TermTranslation $row): TermTranslation => new TermTranslation($row->id, $row->termId, $row->locale, $row->name, $row->slug, $kind, 'root'), $this->blog->termTranslations($id));
                        $plan = $this->slugs->resolve($rows);
                        $this->confirmSlugs($options, $plan['changes']);
                        $this->trees->moveSubtree($key, $id, null);
                        $position = $this->trees->subtree($key, $id)[0];
                        $this->blog->saveTerm(new Term($id, $position->sortOrder, trashed: true), $plan['rows']);
                    }
                }
            }
            $this->blog->trashTerm($id, $trashed);

            if (TaxonomyType::Category === $kind) {
                $this->rememberPaths($before);
            }
        }, $key);
    }

    /** @param array<array-key, mixed> $body */
    public function reorder(array $body, ?string $root = null): void
    {
        $root ??= Term::TREE;
        $this->read->requireRoot($root);
        $this->run(TaxonomyType::Category, function () use ($body, $root): void {
            $this->members($body, ['parentId', 'ids']);
            $parent = $this->nullableId($body, 'parentId');
            $this->target($parent, TaxonomyType::Category, root: $root);
            $raw = $body['ids'] ?? null;

            if (!\is_array($raw) || !array_is_list($raw) || \count($raw) > 10000) {
                throw new \InvalidArgumentException('Invalid sibling list.');
            }
            $ids = [];

            foreach ($raw as $id) {
                if (!\is_string($id)) {
                    throw new \InvalidArgumentException('Invalid category ID.');
                }
                BlogContent::uuid($id);
                $ids[] = $id;
            }
            $terms = array_column($this->blog->terms(), null, 'id');
            $siblings = array_values(array_filter($this->trees->nodes($root), static fn (TreePosition $node): bool => $node->parentId === $parent));
            $live = array_values(array_map(static fn (TreePosition $node): string => $node->id, array_filter($siblings, static fn (TreePosition $node): bool => false === ($terms[$node->id]->trashed ?? true))));
            $expected = $live;
            $provided = $ids;
            sort($expected);
            sort($provided);

            if ($expected !== $provided) {
                throw new \InvalidArgumentException('Choose every live sibling exactly once.');
            }
            $next = 0;
            $merged = array_map(static function (TreePosition $node) use ($terms, $ids, &$next): string {
                return true === ($terms[$node->id]->trashed ?? true) ? $node->id : $ids[$next++];
            }, $siblings);
            $this->trees->reorder($root, $parent, $merged);
        }, $root);
    }

    /** @param array<array-key, mixed> $body */
    public function merge(string $id, array $body): string
    {
        return $this->run(TaxonomyType::Tag, function () use ($id, $body): string {
            $this->members($body, ['targetId', 'confirm', 'usageRevision']);
            $current = $this->read->admin('tags', $id);

            if ($current['trashed']) {
                throw new Rejected(Rejection::StateConflict, violations: [['field' => 'taxonomy', 'code' => 'trash']]);
            }
            $this->confirmation($current, $body, true);
            $target = $this->nullableId($body, 'targetId');

            if (null === $target) {
                throw new \InvalidArgumentException('Choose the merge target.');
            }

            if (true === $this->blog->term($target)?->trashed) {
                throw new Rejected(Rejection::StateConflict, violations: [['field' => 'taxonomy', 'code' => 'trash']]);
            }
            $this->target($target, TaxonomyType::Tag, $id);
            $translations = $this->blog->termTranslations($target);
            $locales = array_fill_keys(array_map(static fn (TermTranslation $row): string => $row->locale, $translations), true);

            foreach ($this->blog->termTranslations($id) as $row) {
                if (!$this->localized->editable($row->locale)) {
                    throw new Rejected(Rejection::NameConflict, members: ['locale' => $row->locale, 'pageId' => $id]);
                }
            }
            $this->taxonomy->redirectAliases($id, $target);

            foreach ($this->blog->termTranslations($id) as $row) {
                if (!isset($locales[$row->locale])) {
                    $translations[] = new TermTranslation(Uuid::v7()->toRfc4122(), $target, $row->locale, $row->name, $row->slug, TaxonomyType::Tag);
                }
                $this->taxonomy->forget($row->locale, $row->slug, 'slug');
                $this->taxonomy->remember(new TermAlias($target, $row->locale, $row->slug, 'tag'));
            }
            $this->taxonomy->reassign(TaxonomyType::Tag, $id, $target);
            $this->blog->deleteTerm($id);
            $this->blog->saveTerm(new Term($target, kind: TaxonomyType::Tag), $translations);

            return $target;
        });
    }

    /** @template T
     * @param callable(): T $work
     *
     * @return T */
    private function run(TaxonomyType $kind, callable $work, string $root = Term::TREE): mixed
    {
        try {
            return $this->lock->run(fn (): mixed => TaxonomyType::Category === $kind ? $this->trees->run($root, function () use ($root, $work): mixed {
                $this->read->requireRoot($root);

                return $work();
            }) : $this->transaction->runWriting($work));
        } catch (\InvalidArgumentException|\DomainException $error) {
            // Structural diagnostics stay in CLI tooling, never in HTTP responses (#791).
            throw new Rejected(Rejection::Validation, previous: $error, violations: [['field' => 'taxonomy', 'code' => 'invalid']]);
        }
    }

    /** @param array<array-key, mixed> $data
     * @param list<string> $allowed */
    private function members(array $data, array $allowed): void
    {
        if ([] !== array_diff(array_keys($data), $allowed)) {
            throw new \InvalidArgumentException('Unknown taxonomy field.');
        }
    }

    /** @param array<array-key, mixed> $data */
    private function nullableId(array $data, string $key): ?string
    {
        $id = $data[$key] ?? null;

        if (null !== $id) {
            if (!\is_string($id)) {
                throw new \InvalidArgumentException('Invalid taxonomy ID.');
            }
            BlogContent::uuid($id);
        }

        return $id;
    }

    private function target(?string $id, TaxonomyType $kind, ?string $source = null, ?string $root = null): void
    {
        if (null === $id) {
            return;
        }
        $term = $this->blog->term($id);

        if ($term instanceof Term && $term->trashed) {
            throw new Rejected(Rejection::Validation, violations: [['field' => 'taxonomy', 'code' => 'trash']]);
        }

        if (!$term instanceof Term || $term->kind !== $kind || $id === $source) {
            throw new \InvalidArgumentException('Invalid taxonomy target.');
        }

        if (TaxonomyType::Category === $kind) {
            $actual = $this->read->rootOf($id);

            if (null !== $root && $actual !== $root) {
                throw new \InvalidArgumentException('The category target belongs to another root.');
            }
        }
    }

    /** @param list<array<array-key,mixed>> $input
     * @return list<TermTranslation> */
    private function rows(string $id, array $input, TaxonomyType $kind, string $scope): array
    {
        $rows = [];
        $locales = [];

        foreach ($input as $row) {
            if (!\is_array($row) || !\is_string($row['locale'] ?? null) || !\is_string($row['name'] ?? null) || !\is_string($row['slug'] ?? null) || isset($locales[$row['locale']])) {
                throw new \InvalidArgumentException('Invalid translation.');
            }
            $this->members($row, ['locale', 'name', 'slug']);
            $locales[$row['locale']] = true;
            $slug = TaxonomyType::Tag === $kind && '' === $row['slug'] ? TagNames::slug($row['name'], $row['locale']) : $row['slug'];
            $rows[] = new TermTranslation(Uuid::v7()->toRfc4122(), $id, $row['locale'], $row['name'], $slug, $kind, $scope);
        }

        return $rows;
    }

    /** @param list<TermTranslation> $rows */
    private function uniqueNames(string $id, array $rows): void
    {
        $names = [];

        foreach ($this->taxonomy->translations(TaxonomyType::Tag) as $row) {
            if ($row->termId !== $id) {
                $names[$row->locale][TagNames::key($row->name)] = true;
            }
        }

        foreach ($rows as $row) {
            if (isset($names[$row->locale][TagNames::key($row->name)])) {
                throw new Rejected(Rejection::NameTaken, members: ['locale' => $row->locale]);
            }
        }
    }

    /** @param array<string, mixed> $current
     * @param array<array-key, mixed> $options */
    private function confirmation(array $current, array $options, bool $required): void
    {
        if (\array_key_exists('confirm', $options) && !\is_bool($options['confirm'])) {
            throw new \InvalidArgumentException('Invalid confirmation.');
        }

        if (\array_key_exists('usageRevision', $options) && (!\is_string($options['usageRevision']) || 1 !== preg_match('/^[a-f0-9]{64}$/D', $options['usageRevision']))) {
            throw new \InvalidArgumentException('Invalid usage revision.');
        }

        if ((\array_key_exists('confirm', $options) && !$options['confirm']) || ($required && (true !== ($options['confirm'] ?? false) || ($options['usageRevision'] ?? null) !== $current['usageRevision']))) {
            throw new Rejected(Rejection::InUse, members: ['postCount' => $current['postCount'], 'childCount' => $current['childCount'], 'usageRevision' => $current['usageRevision']]);
        }
    }

    /** @param array<array-key, mixed> $body
     * @param list<array{id: string, locale: string, slug: string, newSlug: string}> $changes */
    private function confirmSlugs(array $body, array $changes): void
    {
        if (\array_key_exists('confirmSlugChanges', $body) && !\is_bool($body['confirmSlugChanges'])) {
            throw new \InvalidArgumentException('Invalid slug confirmation.');
        }

        if ([] !== $changes && true !== ($body['confirmSlugChanges'] ?? false)) {
            throw new Rejected(Rejection::NameConflict, members: ['slugChanges' => $changes]);
        }
    }

    private function rememberFlat(string $id): void
    {
        foreach ($this->blog->termTranslations($id) as $row) {
            if (!$this->localized->editable($row->locale)) {
                continue;
            }
            $owner = $this->taxonomy->alias($row->locale, $row->slug, 'flat');

            if (null === $owner || $owner === $id) {
                $this->taxonomy->remember(new TermAlias($id, $row->locale, $row->slug, 'flat'));
            }
        }
    }

    /** @param array<string, array<string, string>> $before */
    private function rememberPaths(array $before): void
    {
        $after = $this->read->paths();

        foreach ($after as $locale => $paths) {
            $claimed = [];

            foreach ($paths as $id => $path) {
                if (isset($claimed[$path]) && $claimed[$path] !== $id) {
                    throw new Rejected(Rejection::NameConflict);
                }
                $claimed[$path] = $id;

                if (($before[$locale][$id] ?? null) === $path) {
                    continue;
                }

                foreach (str_contains($path, '/') ? ['path'] : ['path', 'flat'] as $source) {
                    $owner = $this->taxonomy->alias($locale, $path, $source);

                    if (null !== $owner && $owner !== $id) {
                        throw new Rejected(Rejection::NameConflict);
                    }
                }
            }
        }

        $after = $this->read->paths();

        foreach ($before as $locale => $paths) {
            if (!$this->localized->editable($locale)) {
                continue;
            }

            foreach ($paths as $id => $path) {
                if (($after[$locale][$id] ?? null) !== $path) {
                    $this->taxonomy->remember(new TermAlias($id, $locale, $path));
                }
            }
        }
    }
}
