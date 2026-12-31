<?php

declare(strict_types=1);

namespace App\Core\Site\Infrastructure;

use App\Core\Shared\Application\DocumentWrites;
use App\Core\Shared\Application\LocalizedValues;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\Trees;
use App\Core\Shared\Domain\TreeChildPolicy;
use App\Core\Site\Application\NavigationRoots;
use App\Core\Site\Application\NavigationStore;
use App\Core\Site\Application\PageRoutes;
use App\Core\Site\Application\PageStore;
use App\Core\Site\Application\ReservedPaths;
use App\Core\Site\Application\StructureEntries;
use App\Core\Site\Domain\NavigationEntry;

final readonly class StructureEntryPaths implements StructureEntries
{
    public function __construct(private ReservedPaths $reserved, private PageStore $catalog, private Trees $trees, private NavigationRoots $roots, private NavigationStore $entries, private DocumentWrites $documents, private LocalizedValues $localized = new LocalizedValues())
    {
    }

    public function run(string $root, callable $work): mixed
    {
        // The inner block writer returns before the tree transaction commits. Keep its media lock until commit.
        return $this->catalog->run(fn (): mixed => $this->documents->run(fn (): mixed => $this->trees->run($root, function () use ($work): mixed {
            $this->catalog->fence();

            return $work();
        })));
    }
    public function withRouteScope(callable $work): mixed
    {
        return $this->catalog->run($work);
    }
    public function requireRoot(string $root): void
    {
        $this->roots->require($root);
    }
    public function revision(string $root): ?int
    {
        return $this->entries->revision($root);
    }
    public function createBuiltin(string $root, string $entryId, array $labels, string $path): void
    {
        $this->createEntry($root, new NavigationEntry($entryId, $labels, 'page', $path), null, null);
    }
    public function createEntry(string $root, NavigationEntry $entry, ?string $parent, ?string $before): void
    {
        $this->trees->insertChild($root, $entry->id, $parent, $before);
        $this->entries->save($entry);
    }
    public function createPage(string $root, string $entryId, string $pageId, array $labels, ?string $parent, ?string $before, bool $visible = true): void
    {
        $this->createEntry($root, new NavigationEntry($entryId, $labels, 'managed', $pageId, visible: $visible, inheritTitle: true), $parent, $before);
    }

    /** Compare the two address prefixes before moving the subtree or promoting its children.
     * @param list<array<string,mixed>> $pages */
    public function guardMove(string $root, string $id, ?string $parent, array $pages, bool $delete = false, bool $addressChange = false): void
    {
        $nodes = array_column($this->trees->nodes($root), null, 'id');
        $node = $nodes[$id] ?? throw new Rejected(Rejection::StoreUnavailable);

        if (!$delete && !$addressChange && $node->parentId === $parent) {
            return;
        }
        $segments = [];

        foreach ($this->entries->entries($root) as $entry) {
            if (PageRoutes::addressed($entry)) {
                $segments[$entry->id] = $entry->address['slugs'] ?? [];
            }
        }

        foreach ($this->catalog->all() as $page) {
            $segments[$page->ownerId] = $page->slugs;
        }

        foreach ($pages as $page) {
            $segments[$page['ownerId']] = $page['slugs'];
        }
        $prefix = static function (?string $ancestor, string $locale) use ($nodes, $segments): ?array {
            $parts = [];

            while (null !== $ancestor) {
                if (isset($segments[$ancestor])) {
                    $slug = $segments[$ancestor][$locale]['slug'] ?? null;

                    if (null === $slug) {
                        return null;
                    }

                    if ('' !== $slug) {
                        $parts[] = $slug;
                    }
                }
                $ancestor = $nodes[$ancestor]->parentId ?? null;
            }

            return $parts;
        };

        foreach ($nodes as $child) {
            if ($child->lft < $node->lft || $child->rgt > $node->rgt || ($delete && $child->id === $id)) {
                continue;
            }

            foreach ($segments[$child->id] ?? [] as $locale => $row) {
                if ($this->localized->editable($locale) || '' === $row['slug']) {
                    continue;
                }

                if ($addressChange || $prefix($delete ? $id : $node->parentId, $locale) !== $prefix($delete ? $node->parentId : $parent, $locale)) {
                    throw new Rejected(Rejection::RouteCollision, members: ['locale' => $locale, 'pageId' => $child->id]);
                }
            }
        }
    }

    public function moveEntry(string $root, string $entryId, string $parent): void
    {
        $this->trees->moveSubtree($root, $entryId, $parent);
    }
    public function removePage(string $root, string $entryId): void
    {
        $this->trees->delete($root, $entryId, TreeChildPolicy::MoveUp);
        $this->entries->delete($entryId);
    }
    public function pathReserved(string $path, string $locale): bool
    {
        return $this->reserved->contains($path, $locale);
    }
}
