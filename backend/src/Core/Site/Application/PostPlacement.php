<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

use App\Core\Content\Application\PageStructure;
use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\Transaction;
use App\Core\Shared\Application\Trees;
use App\Core\Shared\Domain\TreeChildPolicy;
use App\Core\Shared\Module\ModuleRegistry;
use App\Core\Site\Domain\ManagedPage;
use App\Core\Site\Domain\NavigationEntry;
use Psr\Log\LoggerInterface;
use Symfony\Component\Uid\Uuid;

final readonly class PostPlacement
{
    public function __construct(
        private PageStore $pages,
        private PageContent $content,
        private NavigationStore $entries,
        private NavigationRoots $roots,
        private Trees $trees,
        private PageRoutes $routes,
        private PagePlacements $placements,
        private PageStructure $v4,
        private ModuleGate $modules,
        private Transaction $transaction,
        private LoggerInterface $securityLogger,
    ) {
    }

    public function enabled(): bool
    {
        return !$this->v4->enabled() && $this->modules->isActive(ModuleRegistry::BLOG);
    }

    /** @return array<string, ManagedPage> */
    public function listings(): array
    {
        $owners = [];

        foreach ($this->pages->all() as $page) {
            if ('listing' === $page->kind) {
                $owners[$page->ownerId] = $page;
            }
        }
        // Stable buckets preserve Structure order within each priority.
        $buckets = [];

        foreach ($this->roots->roots() as $root) {
            $entries = array_column($this->entries->entries($root->id), null, 'id');
            $hidden = [];

            foreach ($this->trees->nodes($root->id) as $node) {
                $hidden[$node->id] = !($entries[$node->id]->visible ?? false) || ($hidden[$node->parentId ?? ''] ?? false);
                $page = $owners[$node->id] ?? null;

                if ($page instanceof ManagedPage) {
                    $priority = !$page->published ? 4 : ($hidden[$node->id] ? 2 : 0);
                    $buckets[$priority + (int) (ModuleRegistry::BLOG !== $page->listing)][$page->id] = $page;
                }
            }
        }
        ksort($buckets);

        return array_merge([], ...array_values($buckets));
    }

    public function movable(string $id): bool
    {
        $page = $this->existing($id);

        return $page instanceof ManagedPage && [] === $this->routes->protectedPaths($page) && $this->owningListing($page) instanceof ManagedPage;
    }

    /** @return array<string,string> */
    public function paths(string $id): array
    {
        if (!$this->enabled() || 'post' !== ($this->content->row($id)['kind'] ?? null) || !($page = $this->existing($id)) instanceof ManagedPage) {
            return [];
        }

        return $this->routes->localizedPaths(true)[$page->id] ?? [];
    }

    /** The caller holds the route lease. Select the owner tree before starting the publication transaction.
     * @param array<string,array{title:string,slug:string}> $translations */
    public function write(string $id, array $translations, ?string $listingId, ?string $actor, callable $work, bool $delete): void
    {
        if (!$this->enabled()) {
            if (null !== $listingId) {
                throw new Rejected(Rejection::Validation);
            }
            $work();

            return;
        }
        $page = $this->existing($id);
        $listing = $previous = null;
        $protected = [];

        if (!$delete) {
            if (!$page instanceof ManagedPage || null !== $listingId) {
                $choices = $this->listings();
                $listing = $choices[$listingId ?? array_key_first($choices) ?? ''] ?? throw new Rejected(Rejection::Validation, violations: [['field' => 'listingId', 'code' => 'invalid']]);
            }

            if ($page instanceof ManagedPage) {
                $previous = $this->owningListing($page);
                $protected = $this->routes->protectedPaths($page);

                if ($listing instanceof ManagedPage && $listing->id === $previous?->id) {
                    $listing = null;
                }

                if ($listing instanceof ManagedPage && (!$previous instanceof ManagedPage || [] !== $protected)) {
                    $this->structureRequired();
                }

                if (!$previous instanceof ManagedPage) {
                    $translations = array_diff_key($translations, $page->labels);
                }
            }
        }

        if (($delete && !$page instanceof ManagedPage) || (!$delete && [] === $translations)) {
            $work();

            return;
        }
        $owner = $page->ownerId ?? $listing->ownerId ?? throw new Rejected(Rejection::VersionConflict);

        foreach ($this->roots->roots() as $root) {
            foreach ($this->trees->nodes($root->id) as $node) {
                if ($node->id !== $owner) {
                    continue;
                }
                $target = $listing instanceof ManagedPage && $previous instanceof ManagedPage ? $this->rootOf($listing) : $root->id;
                $this->trees->run($root->id, function () use ($target, $root, $node, $work, $id, $translations, $listing, $page, $actor, $delete, $protected, $previous): void {
                    if ($delete && $page instanceof ManagedPage) {
                        $this->pages->fence();
                        $this->remove($root->id, $page);
                    }
                    $work();

                    if (!$delete) {
                        $this->place($target, $listing->ownerId ?? $node->parentId, $id, $translations, $listing, $page, $actor, $protected, $root->id);

                        if ($listing instanceof ManagedPage && $previous instanceof ManagedPage && $page instanceof ManagedPage) {
                            if ($target === $root->id) {
                                $this->trees->moveSubtree($target, $page->ownerId, $listing->ownerId);
                            } else {
                                $this->trees->delete($root->id, $page->ownerId, TreeChildPolicy::MoveUp);
                                $this->trees->insertChild($target, $page->ownerId, $listing->ownerId);
                            }
                            $this->saveMembers($previous, array_values(array_diff($previous->members, [$page->id])));
                        }

                        // A visibility period can end without another write to remember the address.
                        if (null !== ($this->content->row($id)['visibleUntil'] ?? null)) {
                            $this->routes->rememberContent($id);
                        }
                    }
                }, $target);

                return;
            }
        }

        throw new Rejected(Rejection::VersionConflict);
    }

    /** @param array<string,array{title:string,slug:string}> $translations
     * @param array<string,string> $protected */
    public function place(string $root, ?string $parent, string $id, array $translations, ?ManagedPage $listing, ?ManagedPage $page, ?string $actor, array $protected = [], ?string $source = null, bool $allowSuffix = true, ?string $newPageId = null, ?string $newOwnerId = null): void
    {
        $labels = $page->labels ?? [];
        $slugs = $page->slugs ?? [];
        $taken = [];

        $before = $this->routes->localizedPaths();

        foreach ($before as $other => $paths) {
            if ($other === $page?->id) {
                continue;
            }

            foreach ($paths as $path) {
                $taken[$path] = true;
            }
        }

        foreach ($translations as $locale => $row) {
            // A draft of another live language must not leak into its breadcrumb.
            if ($page instanceof ManagedPage) {
                $row['title'] = $this->content->published($id, $locale, false)['title'] ?? $row['title'];
            }
            $label = trim((string) preg_replace('/\p{Cf}/u', '', $row['title']));
            $labels[$locale] = mb_substr('' === $label ? $row['slug'] : $label, 0, 120);

            if (isset($protected[$locale])) {
                continue;
            }
            $base = rtrim(substr($row['slug'], 0, 160), '-');
            $path = $this->routes->proposal($root, $parent, [$locale => ['slug' => $base, 'automatic' => false]])[$locale] ?? null;
            $slug = $base;

            for ($n = 2; null !== $path && isset($taken[substr($path, 0, -strlen($base)) . $slug]); ++$n) {
                if (!$allowSuffix) {
                    throw new \RuntimeException('A demo page address is already in use.');
                }
                $suffix = '-' . $n;
                $slug = rtrim(substr($base, 0, 160 - strlen($suffix)), '-') . $suffix;
            }

            if (null !== $path) {
                $address = substr($path, 0, -strlen($base)) . $slug;

                if ($address !== ($before[$page->id ?? ''][$locale] ?? null) || $listing instanceof ManagedPage) {
                    $this->routes->validatePostPath($locale, $address);
                }
            }
            $slugs[$locale] = ['slug' => $slug, 'automatic' => false];
        }
        $pageId = $page->id ?? $newPageId ?? Uuid::v7()->toRfc4122();
        $owner = $page->ownerId ?? $newOwnerId ?? Uuid::v7()->toRfc4122();

        if (!$page instanceof ManagedPage) {
            $this->trees->insertChild($root, $owner, $parent);
        }

        if ($page instanceof ManagedPage && !$listing instanceof ManagedPage && $labels === $page->labels && $slugs === $page->slugs) {
            return;
        }

        if (!$page instanceof ManagedPage || $labels !== $page->labels) {
            $entry = $page instanceof ManagedPage ? array_find($this->entries->entries($source ?? $root), static fn (NavigationEntry $e): bool => $e->id === $owner) : null;
            $this->entries->save(new NavigationEntry($owner, $labels, 'managed', $pageId, $entry->visible ?? false, access: $entry->access ?? 'everyone', accessGroups: $entry->accessGroups ?? []));
        }
        $this->pages->save(new ManagedPage($pageId, $owner, 'page', $labels, $slugs, $id, $page->members ?? [], $page->listing ?? ModuleRegistry::BLOG, $page->published ?? false, ($page->version ?? 0) + 1, $page->includeSubListings ?? true));

        if ($listing instanceof ManagedPage) {
            if (count($listing->members) >= 1000) {
                throw new Rejected(Rejection::Validation, violations: [['field' => 'listingId', 'code' => 'listing_full']]);
            }
            $this->saveMembers($listing, [...$listing->members, $pageId]);
        }
        $this->transaction->afterCommit(fn () => $this->securityLogger->info('Post placed.', ['event' => 'content_placement', 'result' => 'success', 'actorId' => $actor, 'contentId' => $id, 'pageId' => $pageId, 'listingId' => $listing?->id]));
    }

    public function existing(string $id): ?ManagedPage
    {
        return array_find($this->pages->all(), static fn (ManagedPage $page): bool => $page->contentId === $id);
    }

    /** Only an unshared hidden member without children belongs to the publisher. */
    private function owningListing(ManagedPage $page): ?ManagedPage
    {
        $memberships = array_filter($this->listings(), static fn (ManagedPage $listing): bool => in_array($page->id, $listing->members, true));

        if (1 !== count($memberships)) {
            return null;
        }
        $listing = reset($memberships);
        $parent = null;

        foreach ($this->roots->roots() as $root) {
            foreach ($this->entries->entries($root->id) as $entry) {
                if ('managed' === $entry->targetType && $entry->targetValue === $page->id && ($entry->visible || $entry->id !== $page->ownerId)) {
                    return null;
                }
            }

            foreach ($this->trees->nodes($root->id) as $node) {
                if ($node->parentId === $page->ownerId) {
                    return null;
                }

                if ($node->id === $page->ownerId) {
                    $parent = $node->parentId;
                }
            }
        }

        return $listing->ownerId === $parent ? $listing : null;
    }

    private function rootOf(ManagedPage $listing): string
    {
        foreach ($this->roots->roots() as $root) {
            if (array_any($this->trees->nodes($root->id), static fn (\App\Core\Shared\Domain\TreePosition $position): bool => $position->id === $listing->ownerId)) {
                return $root->id;
            }
        }

        throw new Rejected(Rejection::VersionConflict);
    }

    private function structureRequired(): never
    {
        throw new Rejected(Rejection::Validation, violations: [['field' => 'listingId', 'code' => 'immutable']]);
    }

    /** @param list<string> $members */
    private function saveMembers(ManagedPage $listing, array $members): void
    {
        $this->pages->save(new ManagedPage($listing->id, $listing->ownerId, 'listing', $listing->labels, $listing->slugs, null, $members, $listing->listing, $listing->published, $listing->version + 1, $listing->includeSubListings));
    }

    /** An operator's menu links and child pages must survive content deletion. */
    private function remove(string $root, ManagedPage $page): void
    {
        $entry = array_find($this->entries->entries($root), static fn (NavigationEntry $entry): bool => $entry->id === $page->ownerId);

        if (null === $entry || $entry->visible || count($this->trees->subtree($root, $entry->id)) > 1) {
            return;
        }
        $parent = array_find($this->trees->nodes($root), static fn (\App\Core\Shared\Domain\TreePosition $node): bool => $node->id === $entry->id)?->parentId;

        if (!array_any($this->listings(), static fn (ManagedPage $listing): bool => $listing->ownerId === $parent && in_array($page->id, $listing->members, true))) {
            return;
        }
        $this->routes->rememberContent($page->contentId ?? '');
        $this->placements->remove($entry->id, true);
        $this->trees->delete($root, $entry->id, TreeChildPolicy::MoveUp);
        $this->entries->delete($entry->id);
    }
}
