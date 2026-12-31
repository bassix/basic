<?php

declare(strict_types=1);

namespace App\Core\Fixtures;

use App\Core\Blog\Application\BlogRepository;
use App\Core\Blog\Domain\PostTag;
use App\Core\Blog\Domain\TaxonomyType;
use App\Core\Blog\Domain\Term;
use App\Core\Media\Application\MediaWriteLock;
use App\Core\Shared\Application\Trees;
use App\Core\Shared\Domain\TreeChildPolicy;
use App\Core\Site\Application\PageContentLifecycle;
use Doctrine\DBAL\Types\Types;
use Doctrine\ORM\EntityManagerInterface;

/** Obsolete taxonomy identities survive partial imports; operator use and children protect them from pruning. */
final readonly class DemoSetTermRecords
{
    private V4SetRecords $ownership;

    public function __construct(
        private EntityManagerInterface $entities,
        private BlogRepository $blog,
        private Trees $trees,
        private PageContentLifecycle $pages,
        private MediaWriteLock $lock,
    ) {
        $this->ownership = new V4SetRecords($entities->getConnection(), 'tx');
    }

    public function stage(DemoSet $set): void
    {
        $this->ownership->stage($set, $this->target($set));
    }

    public function prune(DemoSet $set): void
    {
        // Match WriteBlog: route, media, then the single category-tree transaction and its usage reads.
        $this->pages->run(fn () => $this->lock->run(fn () => $this->pruneWithinScope($set)));
    }

    private function pruneWithinScope(DemoSet $set): void
    {
        $target = $this->target($set);
        $obsolete = array_diff($this->ownership->read($set), $target);

        if ([] === $obsolete) {
            return;
        }
        $this->trees->run(Term::TREE, function () use (&$target, $obsolete): void {
            $parents = array_column($this->trees->nodes(Term::TREE), 'parentId');
            $db = $this->entities->getConnection();

            foreach ($obsolete as $key => $id) {
                $term = $this->blog->term($id);

                if (!$term instanceof Term) {
                    continue;
                }
                $query = 'SELECT term_id FROM page_category WHERE term_id = ? UNION ALL SELECT term_id FROM page_tag WHERE term_id = ?';
                $pageUse = false !== $db->fetchOne($query, [$id, $id], [Types::STRING, Types::STRING]);
                $postUse = $this->blog->termInUse($id)
                    || 0 !== $this->entities->getRepository(PostTag::class)->count(['termId' => $id]);

                if ($pageUse || $postUse || \in_array($id, $parents, true)) {
                    $target[$key] = $id;

                    continue;
                }
                $this->blog->deleteTerm($id);

                if (TaxonomyType::Category === $term->kind) {
                    $this->trees->delete(Term::TREE, $id, TreeChildPolicy::MoveUp);
                }
            }
        });
        $this->ownership->save($set, $target);
    }

    /** @return array<string, string> */
    private function target(DemoSet $set): array
    {
        $target = [];

        foreach (['categories', 'tags'] as $collection) {
            foreach (array_keys($set->terms[$collection]) as $key) {
                $id = $set->uuid('term', $collection . ':' . $key);
                $target[$this->ownership->key($set, 't', $id)] = $id;
            }
        }

        return $target;
    }
}
