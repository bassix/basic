<?php

declare(strict_types=1);

namespace App\Core\Blog\Application;

use App\Core\Blog\Domain\TaxonomyType;
use App\Core\Blog\Domain\Term;
use App\Core\Media\Application\MediaWriteLock;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\TreeRootStore;
use App\Core\Shared\Application\Trees;
use App\Core\Site\Application\PublicCategoryNavigationUsage;

/** Informed bulk removal reuses the existing one-tree and membership operations inside one outer transaction. */
final readonly class TaxonomyRootRemoval
{
    public function __construct(private TaxonomyRoots $roots, private TreeRootStore $store, private Trees $trees, private ReadTaxonomy $read, private BlogRepository $blog, private TaxonomyRepository $taxonomy, private MediaWriteLock $lock, private PublicCategoryNavigationUsage $navigation)
    {
    }

    /** Navigation aggregates are included only for an independently authorized navigation operator.
     * @return array{key: string, mode: string, revision: int, treeRevision: int, usageRevision: string, categoryCount: int, trashCount: int, postCount: int, membershipCount: int, preservedIds: list<string>, removedIds: list<string>, navigationReferenceCount: ?int} */
    public function preview(string $key, bool $navigationAllowed): array
    {
        $this->roots->require($key);
        $nodes = $this->trees->nodes($key);
        $positions = [];

        foreach ($nodes as $node) {
            $positions[$node->id] = $node;
        }
        $preserved = [];

        if (Term::TREE === $key && isset($positions[Term::DEFAULT_ID])) {
            $id = Term::DEFAULT_ID;

            do {
                $preserved[] = $id;
                $id = $positions[$id]->parentId;
            } while (null !== $id);
        }
        $terms = array_column($this->blog->terms(), null, 'id');
        $removed = array_values(array_filter(array_diff(array_keys($positions), $preserved), static fn (string $id): bool => false === ($terms[$id]->trashed ?? false)));
        $trashCount = count(array_filter(array_keys($positions), static fn (string $id): bool => true === ($terms[$id]->trashed ?? false)));
        $members = $this->taxonomy->membersFor(TaxonomyType::Category, $removed);
        $posts = [];
        $membershipCount = 0;

        foreach ($members as $rows) {
            $membershipCount += \count($rows);
            $posts += $rows;
        }
        $rows = [...$this->read->items('categories', admin: true, root: $key)['items'], ...$this->read->items('categories', admin: true, root: $key, trash: true)['items']];
        $revision = $this->store->revision(TaxonomyRoots::CONSUMER);
        $treeRevision = $this->store->treeRevision($key);
        $references = $navigationAllowed ? $this->navigation->count($removed) : null;
        $digest = hash('sha256', json_encode([$key, $revision, $treeRevision, $nodes, $rows, $members, $preserved, $references], \JSON_THROW_ON_ERROR));

        return ['key' => $key, 'mode' => Term::TREE === $key ? 'clear' : 'delete', 'revision' => $revision, 'treeRevision' => $treeRevision, 'usageRevision' => $digest, 'categoryCount' => \count($positions), 'trashCount' => $trashCount, 'postCount' => \count($posts), 'membershipCount' => $membershipCount, 'preservedIds' => $preserved, 'removedIds' => $removed, 'navigationReferenceCount' => $references];
    }

    /** @param array<array-key, mixed> $body */
    public function remove(string $key, array $body, bool $navigationAllowed): void
    {
        if ([] !== array_diff(array_keys($body), ['revision', 'treeRevision', 'usageRevision', 'confirm', 'acknowledgeLinks']) || true !== ($body['confirm'] ?? null) || true !== ($body['acknowledgeLinks'] ?? null) || !\is_int($body['treeRevision'] ?? null) || !\is_string($body['usageRevision'] ?? null) || 1 !== preg_match('/^[a-f0-9]{64}$/D', $body['usageRevision'])) {
            throw new Rejected(Rejection::InvalidRequest);
        }
        $revision = $this->roots->expected($body);
        $this->roots->require($key);
        $this->lock->run(function () use ($key, $body, $navigationAllowed, $revision): void {
            $this->store->run(TaxonomyRoots::CONSUMER, $revision, $key, function () use ($key, $body, $navigationAllowed): void {
                $this->roots->require($key);
                $current = $this->preview($key, $navigationAllowed);

                if ($body['treeRevision'] !== $current['treeRevision'] || !hash_equals($current['usageRevision'], $body['usageRevision'])) {
                    throw new Rejected(Rejection::InUse, members: ['postCount' => $current['postCount'], 'childCount' => $current['categoryCount'], 'usageRevision' => $current['usageRevision']]);
                }

                if ('delete' === $current['mode'] && 0 < $current['categoryCount']) {
                    throw new Rejected(Rejection::StateConflict, members: ['categoryCount' => $current['categoryCount'], 'trashCount' => $current['trashCount']]);
                }

                foreach ($current['removedIds'] as $id) {
                    $this->blog->trashTerm($id, true);
                }

                if ('delete' === $current['mode']) {
                    $this->roots->removeDescriptor($key);
                }
            });
        });
    }
}
