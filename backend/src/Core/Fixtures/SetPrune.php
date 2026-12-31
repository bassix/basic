<?php

declare(strict_types=1);

namespace App\Core\Fixtures;

use App\Core\Blog\Application\BlogRepository;
use App\Core\Blog\Application\WriteBlog;
use App\Core\Blog\Domain\Post;
use App\Core\Media\Application\MediaWriteLock;
use App\Core\Shared\Application\Transaction;
use App\Core\Shared\Application\Trees;
use App\Core\Shared\Domain\TreeChildPolicy;
use App\Core\Shared\Domain\TreePosition;
use App\Core\Site\Application\NavigationStore;
use App\Core\Site\Application\PageRoutes;
use App\Core\Site\Application\PageStore;
use App\Core\Site\Domain\ManagedPage;
use App\Core\Site\Domain\NavigationEntry;
use Doctrine\ORM\EntityManagerInterface;

/** Durable ownership for the legacy writer; only identities outside the target plan are pruned. */
final readonly class SetPrune
{
    private V4SetRecords $ownership;

    public function __construct(
        private EntityManagerInterface $entities,
        private Trees $trees,
        private PageStore $pages,
        private NavigationStore $entries,
        private BlogRepository $blog,
        private WriteBlog $writeBlog,
        private PageRoutes $routes,
        private MediaWriteLock $lock,
        private Transaction $transaction,
    ) {
        $this->ownership = new V4SetRecords($entities->getConnection(), 'v3');
    }

    /** @param list<array{
     *     root: string,
     *     entry: NavigationEntry,
     *     parent: ?string,
     *     before: ?string,
     *     page: ?ManagedPage,
     *     name: string,
     * }> $plan
     * @param list<string> $blogKeys
     *
     * @return array<string, string> */
    public function target(DemoSet $set, array $plan, array $blogKeys = []): array
    {
        $records = [];

        foreach ($plan as $record) {
            $id = $record['entry']->id;
            $records[$this->ownership->key($set, 'e', $id)] = $id;

            if ($record['page'] instanceof ManagedPage) {
                $id = $record['page']->id;
                $records[$this->ownership->key($set, 'p', $id)] = $id;
            }
        }

        foreach ($set->contents as $row) {
            $id = $set->uuid('content', $row['id']);
            $records[$this->ownership->key($set, 'c', $id)] = $id;
        }

        foreach ($blogKeys as $key) {
            $entry = $set->uuid('entry:' . NavigationEntry::TREE, $key);
            $page = $set->uuid('page', $key);
            $records[$this->ownership->key($set, 'e', $entry)] = $entry;
            $records[$this->ownership->key($set, 'p', $page)] = $page;
        }

        return $records;
    }

    /** @return array<string, string> */
    public function read(DemoSet $set): array
    {
        return $this->ownership->read($set);
    }

    /** Refuse shared editorial content before even removing the completion receipt.
     * @param array<string, string> $target */
    public function preflight(DemoSet $set, array $target): void
    {
        $this->assertExclusive($set, $target, 'nothing was changed');
    }

    /** @param array<string, string> $target */
    public function stage(DemoSet $set, array $target): void
    {
        $db = $this->entities->getConnection();
        $db->transactional(function () use ($set, $target, $db): void {
            $old = $this->ownership->read($set);
            $this->ownership->stage($set, $target);
            new V4SetRecords($db, 'rc')->saveIds($set, array_values($target));
            new V4SetRecords($db, 'rr')->saveIds($set, array_values(array_diff($old, $target)));
        });
    }

    /** @param array<string, string> $target */
    public function finish(DemoSet $set, array $target): void
    {
        // Keep the shared route scope through all prune commits, without enclosing both trees in one transaction.
        $this->pages->run(fn () => $this->lock->run(fn () => $this->finishWithinScope($set, $target)));
    }

    /** @param array<string, string> $target */
    private function assertExclusive(DemoSet $set, array $target, string $outcome): void
    {
        $owned = $target + $this->read($set);

        foreach ($this->pages->all() as $page) {
            if (null !== $page->contentId
                && isset($owned[$this->ownership->key($set, 'c', $page->contentId)])
                && !isset($owned[$this->ownership->key($set, 'p', $page->id)])) {
                throw new \RuntimeException('A set content is used by a foreign page; ' . $outcome . '.');
            }
        }
    }

    /** @param array<string, string> $target */
    private function finishWithinScope(DemoSet $set, array $target): void
    {
        $obsolete = array_diff($this->read($set), $target);
        $deferred = $this->deferred($obsolete);
        $obsolete = array_diff_key($obsolete, $deferred);

        foreach ([NavigationEntry::TREE, 'nav:footer'] as $root) {
            $this->pages->run(fn () => $this->trees->run($root, function () use ($root, $set, $target, $obsolete): void {
                $this->pages->fence();
                $this->assertExclusive($set, $target, 'pruning was refused');
                $publicBefore = $this->routes->paths(true);
                $contentBefore = $this->routes->contentIds();
                $nodes = $this->trees->nodes($root);

                foreach ($this->pages->all() as $page) {
                    $ownedHere = array_any($nodes, static fn (TreePosition $node): bool => $node->id === $page->ownerId);

                    if ($ownedHere && isset($obsolete[$this->ownership->key($set, 'p', $page->id)])) {
                        $this->pages->remove($page->id);
                    }
                }

                foreach (array_reverse($nodes) as $node) {
                    if (isset($obsolete[$this->ownership->key($set, 'e', $node->id)])) {
                        $this->trees->delete($root, $node->id, TreeChildPolicy::MoveUp);
                        $this->entries->delete($node->id);
                    }
                }
                $this->routes->paths(validateReserved: true);
                $this->routes->rememberChanges($publicBefore, $this->routes->paths(true), $contentBefore);
            }));
        }

        $this->transaction->runWriting(function () use ($set, $target, $obsolete, $deferred): void {
            $this->pages->fence();
            $this->assertExclusive($set, $target, 'pruning was refused');

            foreach ($obsolete as $key => $id) {
                $content = str_starts_with($key, $this->ownership->kind($set, 'c'));

                if ($content && $this->blog->post($id) instanceof Post) {
                    $this->writeBlog->removeOwned($id);
                }
            }
            $this->ownership->save($set, $target + $deferred);
            new V4SetRecords($this->entities->getConnection(), 'rc')->saveIds($set, [] === $deferred ? [] : array_values($target));
            new V4SetRecords($this->entities->getConnection(), 'rr')->saveIds($set, array_values($deferred));
        });
    }

    /** A draft/scheduled successor cannot retire the live predecessor or the nodes/content serving its address.
     * @param array<string, string> $obsolete
     *
     * @return array<string, string> */
    private function deferred(array $obsolete): array
    {
        $planned = $this->routes->paths();
        $keep = [];

        foreach ($this->routes->paths(true) as $id => $locales) {
            foreach ($locales as $locale => $path) {
                if (($planned[$id][$locale] ?? null) !== $path) {
                    $keep[$id] = true;
                }
            }
        }
        $pages = $this->pages->all();

        foreach ([NavigationEntry::TREE, 'nav:footer'] as $root) {
            foreach ($this->trees->nodes($root) as $node) {
                $page = array_find($pages, static fn (ManagedPage $page): bool => $page->ownerId === $node->id);
                $identity = $page instanceof ManagedPage ? $page->id : $node->id;

                if (isset($keep[$identity])) {
                    if (!$page instanceof ManagedPage) {
                        foreach ($this->trees->subtree($root, $node->id) as $descendant) {
                            $keep[$descendant->id] = true;
                        }
                    }

                    foreach ($this->trees->breadcrumb($root, $node->id) as $ancestor) {
                        $keep[$ancestor->id] = true;
                    }
                    $keep[$node->id] = true;
                }
            }
        }

        foreach ($pages as $page) {
            if (isset($keep[$page->ownerId])) {
                $keep[$page->id] = true;
                $keep[$page->contentId ?? ''] = true;
            }
        }

        return array_filter($obsolete, static fn (string $id): bool => isset($keep[$id]));
    }
}
