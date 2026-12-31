<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

use App\Core\Content\Application\PageStructure;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\TreeRootStore;
use App\Core\Shared\Application\Trees;
use App\Core\Shared\Domain\TreeChildPolicy;
use App\Core\Shared\Domain\TreePosition;
use App\Core\Site\Domain\NavigationEntry;

/** One selected tree and catalog commit together; no other root or target content is deleted. */
final readonly class NavigationRootRemoval
{
    public function __construct(private NavigationRoots $roots, private TreeRootStore $catalog, private NavigationStore $entries, private Trees $trees, private ReadNavigation $read, private PageStore $pages, private PagePlacements $placements, private PageRoutes $paths, private ?PageStructure $contentPages = null)
    {
    }

    /** @return array{key:string,mode:string,revision:int,treeRevision:int,usageRevision:string,entryCount:int,bound:bool,initialized:bool} */
    public function preview(string $key): array
    {
        $this->roots->require($key);
        $state = $this->read->admin($key);
        $revision = $this->catalog->revision(NavigationRoots::CONSUMER);
        $treeRevision = $this->catalog->treeRevision($key);
        // Missing and revision-zero empty structures normalize alike: confirming clear deliberately initializes them.
        // Every competing committed write advances the structural revision and invalidates this confirmation.
        $digest = hash('sha256', json_encode([$key, $revision, $treeRevision, $state['items'], $this->paths->revision()], JSON_THROW_ON_ERROR));

        return ['key' => $key, 'mode' => \in_array($key, [NavigationEntry::TREE, 'nav:footer'], true) ? 'clear' : 'delete', 'revision' => $revision, 'treeRevision' => $treeRevision, 'usageRevision' => $digest, 'entryCount' => count($state['items']), 'bound' => \in_array($key, [NavigationEntry::TREE, 'nav:footer'], true), 'initialized' => null !== $this->entries->revision($key)];
    }

    /** @param array<array-key,mixed> $body */
    public function remove(string $key, array $body): void
    {
        if ([] !== array_diff(array_keys($body), ['revision', 'treeRevision', 'usageRevision', 'confirm', 'confirmMembershipRemoval']) || true !== ($body['confirm'] ?? null) || !is_int($body['treeRevision'] ?? null) || $body['treeRevision'] < 0 || !is_string($body['usageRevision'] ?? null) || 1 !== preg_match('/^[a-f0-9]{64}$/D', $body['usageRevision'])) {
            throw new Rejected(Rejection::InvalidRequest);
        }
        $revision = $this->roots->expected($body);
        $this->roots->require($key);
        $this->pages->run(fn () => $this->catalog->run(NavigationRoots::CONSUMER, $revision, $key, function () use ($key, $body): void {
            $this->pages->fence();
            $this->roots->require($key);
            $current = $this->preview($key);

            if ($body['treeRevision'] !== $current['treeRevision'] || !hash_equals($current['usageRevision'], $body['usageRevision'])) {
                throw new Rejected(Rejection::VersionConflict);
            }

            if ($this->contentPages instanceof PageStructure && $this->contentPages->enabled() && [] !== $this->contentPages->pages($key)) {
                throw new Rejected(Rejection::StateConflict, violations: [['field' => 'root', 'code' => 'page_attached']]);
            }
            $publicBefore = $this->paths->paths(true);
            $contentBefore = $this->paths->contentIds();
            $nodes = $this->trees->nodes($key);
            $this->placements->assertRemovalAllowed(array_map(static fn (TreePosition $node): string => $node->id, $nodes), true === ($body['confirmMembershipRemoval'] ?? false));

            foreach (array_reverse($nodes) as $node) {
                $this->placements->remove($node->id, true === ($body['confirmMembershipRemoval'] ?? false));
                $this->entries->delete($node->id);
                $this->trees->delete($key, $node->id, TreeChildPolicy::MoveUp);
            }

            $this->paths->paths(validateReserved: true);
            $this->paths->rememberChanges($publicBefore, $this->paths->paths(true), $contentBefore);

            $this->contentPages?->changed($key, confirmed: true);

            if ('delete' === $current['mode']) {
                $this->roots->removeDescriptor($key);
            }
        }));
    }
}
