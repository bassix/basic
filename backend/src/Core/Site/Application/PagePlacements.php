<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Site\Domain\ManagedPage;

/** Removing an appearance preserves shared content and promotes another appearance when available. */
final readonly class PagePlacements
{
    public function __construct(private PageStore $pages, private NavigationStore $entries, private NavigationRoots $roots, private PageRoutes $routes)
    {
    }

    /** Check the original selection before a bulk removal can detach its member Pages.
     * @param list<string> $entryIds */
    public function assertRemovalAllowed(array $entryIds, bool $confirmMembershipRemoval): void
    {
        if ($confirmMembershipRemoval) {
            return;
        }

        $pages = $this->pages->all();

        foreach ($pages as $page) {
            if (!\in_array($page->ownerId, $entryIds, true)) {
                continue;
            }
            $changesSelection = [] !== $page->members;

            foreach ($pages as $listing) {
                if (\in_array($page->id, $listing->members, true)) {
                    $changesSelection = true;

                    break;
                }
            }

            if (!$changesSelection) {
                continue;
            }

            foreach ($this->roots->roots() as $root) {
                foreach ($this->entries->entries($root->id) as $entry) {
                    if (!\in_array($entry->id, $entryIds, true) && 'managed' === $entry->targetType && $entry->targetValue === $page->id) {
                        continue 3;
                    }
                }
            }

            throw new Rejected(Rejection::Validation, violations: [['field' => 'page', 'code' => 'membership_confirmation']]);
        }
    }

    /** Managed kinds keep their identity; only a lossy kind change needs additional consent. */
    public function changeKind(ManagedPage $previous, ManagedPage $next, bool $confirmMembershipRemoval): void
    {
        if ($previous->kind === $next->kind) {
            return;
        }
        $detachesMembers = 'page' === $previous->kind && 'page' !== $next->kind && array_any($this->pages->all(), static fn (ManagedPage $listing): bool => \in_array($previous->id, $listing->members, true));

        if (([] !== array_diff($previous->members, $next->members) || $detachesMembers) && !$confirmMembershipRemoval) {
            throw new Rejected(Rejection::Validation, violations: [['field' => 'page', 'code' => 'membership_confirmation']]);
        }

        if ($detachesMembers) {
            $this->detachMemberships($previous->id);
        }
    }

    public function remove(string $entryId, bool $confirmMembershipRemoval): void
    {
        $this->assertRemovalAllowed([$entryId], $confirmMembershipRemoval);

        foreach ($this->pages->all() as $page) {
            if ($page->ownerId !== $entryId) {
                continue;
            }

            foreach ($this->roots->roots() as $root) {
                foreach ($this->entries->entries($root->id) as $entry) {
                    if ($entry->id !== $entryId && 'managed' === $entry->targetType && $entry->targetValue === $page->id) {
                        $this->routes->guardOwner($page, $root->id, $entry->id);
                        $this->pages->save(new ManagedPage($page->id, $entry->id, $page->kind, $page->labels, $page->slugs, $page->contentId, $page->members, $page->listing, $page->published, $page->version + 1, $page->includeSubListings));

                        return;
                    }
                }
            }

            $this->pages->remove($page->id);

            $this->detachMemberships($page->id);
        }
    }
    private function detachMemberships(string $id): void
    {
        foreach ($this->pages->all() as $listing) {
            if (\in_array($id, $listing->members, true)) {
                $this->pages->save(new ManagedPage($listing->id, $listing->ownerId, $listing->kind, $listing->labels, $listing->slugs, $listing->contentId, array_values(array_diff($listing->members, [$id])), $listing->listing, $listing->published, $listing->version + 1, $listing->includeSubListings));
            }
        }
    }

}
