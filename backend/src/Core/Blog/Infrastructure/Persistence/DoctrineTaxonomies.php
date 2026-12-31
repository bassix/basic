<?php

declare(strict_types=1);

namespace App\Core\Blog\Infrastructure\Persistence;

use App\Core\Blog\Application\PublicLanguages;
use App\Core\Blog\Application\TaxonomyRepository;
use App\Core\Blog\Application\TaxonomyRoots;
use App\Core\Blog\Domain\Post;
use App\Core\Blog\Domain\PostCategory;
use App\Core\Blog\Domain\PostTag;
use App\Core\Blog\Domain\PostTranslation;
use App\Core\Blog\Domain\TaxonomyType;
use App\Core\Blog\Domain\Term;
use App\Core\Blog\Domain\TermAlias;
use App\Core\Blog\Domain\TermTranslation;
use App\Core\Content\Application\TaxonomyPages;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\SiteLanguages;
use App\Core\Shared\Domain\FixtureLoad;
use App\Core\Shared\Domain\TreeNode;
use App\Core\Shared\Domain\TreeRoot;
use Doctrine\DBAL\Types\Types;
use Doctrine\ORM\EntityManagerInterface;

final readonly class DoctrineTaxonomies implements TaxonomyRepository
{
    public function __construct(private EntityManagerInterface $em, private Clock $clock, private PublicLanguages $public, private TaxonomyPages $pages, private SiteLanguages $languages = new SiteLanguages())
    {
    }

    public function translations(TaxonomyType $kind): array
    {
        return $this->em->getRepository(TermTranslation::class)->findBy(['kind' => $kind], ['termId' => 'ASC', 'locale' => 'ASC']);
    }

    public function trashedPostCounts(TaxonomyType $kind): array
    {
        return $this->pages->enabled() ? $this->pages->counts($kind->value, true) : [];
    }

    public function counts(TaxonomyType $kind, ?string $locale = null, ?\DateTimeImmutable $publicAt = null, bool $descendants = false): array
    {
        if ($this->pages->enabled() && !$publicAt instanceof \DateTimeImmutable) {
            return $this->pages->counts($kind->value);
        }
        $link = TaxonomyType::Category === $kind ? PostCategory::class : PostTag::class;
        $nested = TaxonomyType::Category === $kind && $descendants;
        $id = $nested ? 'ancestor.id' : 'm.termId';
        $q = $this->em->createQueryBuilder()->select($id . ' AS id', 'COUNT(DISTINCT p.id) AS count')->from($link, 'm')->innerJoin(Post::class, 'p', 'WITH', 'p.id = m.postId')->groupBy($id);

        if ($nested) {
            $q->innerJoin(TreeNode::class, 'node', 'WITH', 'node.id = m.termId')
                ->innerJoin(TreeRoot::class, 'root', 'WITH', 'root.id = IDENTITY(node.tree) AND root.consumer = :consumer AND root.purpose = :purpose')
                ->innerJoin(TreeNode::class, 'ancestor', 'WITH', 'ancestor.tree = node.tree AND node.lft >= ancestor.lft AND node.rgt <= ancestor.rgt')->setParameter('consumer', TaxonomyRoots::CONSUMER)->setParameter('purpose', TaxonomyRoots::PURPOSE);
        }

        if ($publicAt instanceof \DateTimeImmutable) {
            $q->innerJoin(Term::class, 'visibleTerm', 'WITH', 'visibleTerm.id = m.termId AND visibleTerm.trashed = false');
            $q->andWhere('p.trashed = false AND p.kind = :kind AND p.status = :status AND p.publishedAt <= :now AND (p.visibleFrom IS NULL OR p.visibleFrom <= :now) AND (p.visibleUntil IS NULL OR p.visibleUntil > :now)')->setParameter('kind', 'post')->setParameter('status', 'published')->setParameter('now', $publicAt);
        }

        if (null !== $locale) {
            $q->innerJoin(PostTranslation::class, 't', 'WITH', 't.postId = p.id AND t.locale = :locale')->setParameter('locale', $locale);
        }

        if (null !== $locale && $publicAt instanceof \DateTimeImmutable) {
            $hidden = $this->public->hiddenIn($locale);

            if ([] !== $hidden) {
                $q->andWhere('p.id NOT IN (:hidden)')->setParameter('hidden', $hidden);
            }
        }
        $result = [];

        foreach ($q->getQuery()->getArrayResult() as $row) {
            $result[(string) $row['id']] = (int) $row['count'];
        }

        return $result;
    }

    public function publicTags(array $contentIds): array
    {
        if ([] === $contentIds) {
            return [];
        }
        $rows = $this->em->createQueryBuilder()
            ->select('p.id AS contentId', 't.termId AS id', 't.locale', 't.name', 't.slug')
            ->from(PostTag::class, 'm')
            ->innerJoin(Term::class, 'visibleTerm', 'WITH', 'visibleTerm.id = m.termId AND visibleTerm.trashed = false')
            ->innerJoin(Post::class, 'p', 'WITH', 'p.id = m.postId')
            ->innerJoin(TermTranslation::class, 't', 'WITH', 't.termId = m.termId')
            ->where('p.id IN (:ids) AND p.trashed = false AND p.kind = :kind AND p.status = :status AND p.publishedAt <= :now AND (p.visibleFrom IS NULL OR p.visibleFrom <= :now) AND (p.visibleUntil IS NULL OR p.visibleUntil > :now)')
            ->setParameter('ids', $contentIds)->setParameter('kind', 'post')->setParameter('status', 'published')->setParameter('now', $this->clock->now())
            ->orderBy('t.name')->addOrderBy('t.termId')->getQuery()->getArrayResult();
        $hidden = $result = [];

        foreach ($rows as $row) {
            $locale = (string) $row['locale'];
            $contentId = (string) $row['contentId'];
            $hidden[$locale] ??= array_fill_keys($this->public->hiddenIn($locale), true);

            if (!isset($hidden[$locale][$contentId])) {
                $result[$locale][$contentId][] = ['id' => (string) $row['id'], 'name' => (string) $row['name'], 'slug' => (string) $row['slug']];
            }
        }

        return $result;
    }

    public function members(TaxonomyType $kind, string $id): array
    {
        return $this->membersFor($kind, [$id])[$id] ?? [];
    }

    public function membersFor(TaxonomyType $kind, array $ids): array
    {
        if ($this->pages->enabled()) {
            return $this->pages->members($kind->value, $ids);
        }

        if ([] === $ids) {
            return [];
        }
        $link = TaxonomyType::Category === $kind ? PostCategory::class : PostTag::class;
        $rows = $this->em->createQueryBuilder()->select('m.termId', 'p.id', 'p.version')->from(Post::class, 'p')->innerJoin($link, 'm', 'WITH', 'm.postId = p.id AND m.termId IN (:ids)')->setParameter('ids', $ids)->orderBy('m.termId')->addOrderBy('p.id')->getQuery()->getArrayResult();
        $result = array_fill_keys($ids, []);

        foreach ($rows as $row) {
            $result[(string) $row['termId']][(string) $row['id']] = (int) $row['version'];
        }

        return $result;
    }

    public function tree(string $id): ?string
    {
        $key = $this->em->getConnection()->createQueryBuilder()->select('tree_key')->from('tree_node')->where('id = :id')->setParameter('id', $id)->fetchOne();

        return false === $key ? null : (string) $key;
    }

    public function reassign(TaxonomyType $kind, string $id, ?string $targetId): void
    {
        if ($this->pages->enabled()) {
            $this->pages->reassign($kind->value, $id, $targetId);
            $this->em->clear();

            return;
        }
        $this->em->flush();
        $category = TaxonomyType::Category === $kind;
        $field = $category ? 'categoryIds' : 'tagIds';
        $link = $category ? PostCategory::class : PostTag::class;

        foreach ($this->members($kind, $id) as $postId => $version) {
            // Read arrays from the database, not a possibly stale immutable ORM snapshot.
            $rows = $this->em->createQueryBuilder()->select('p')->from(Post::class, 'p')->where('p.id = :id AND p.version = :version')->setParameter('id', $postId)->setParameter('version', $version)->getQuery()->getArrayResult();

            if ([] === $rows) {
                throw new Rejected(Rejection::VersionConflict);
            }
            $old = $rows[0][$field];

            if (!\is_array($old) || !array_is_list($old) || !\in_array($id, $old, true)) {
                throw new Rejected(Rejection::StoreUnavailable);
            }
            $ids = [];

            foreach ($old as $termId) {
                if (!\is_string($termId)) {
                    throw new Rejected(Rejection::StoreUnavailable);
                }

                if ($id !== $termId) {
                    $ids[] = $termId;
                }
            }
            $insert = null !== $targetId && !\in_array($targetId, $ids, true);

            if ($insert && null !== $targetId) {
                $ids[] = $targetId;
            }
            $changed = $this->em->createQueryBuilder()->update(Post::class, 'p')->set('p.' . $field, ':ids')->set('p.version', ':next')->set('p.updatedAt', ':updated')
                ->where('p.id = :id AND p.version = :expected')->setParameter('ids', $ids, Types::JSON)->setParameter('next', $version + 1)->setParameter('updated', $this->clock->now(), Types::DATETIME_IMMUTABLE)->setParameter('id', $postId)->setParameter('expected', $version)->getQuery()->execute();

            if (1 !== $changed) {
                throw new Rejected(Rejection::VersionConflict);
            }
            $this->em->createQuery('DELETE FROM ' . $link . ' m WHERE m.postId = :post AND m.termId = :term')->execute(['post' => $postId, 'term' => $id]);

            if ($insert && null !== $targetId) {
                $this->em->persist(new $link($postId, $targetId));
                $this->em->flush();
            }
        }
        $this->em->clear();
    }

    public function slugUsed(TaxonomyType $kind, string $locale, string $scope, string $slug, string $exceptId, ?string $deletingId = null): bool
    {
        $query = $this->em->createQueryBuilder()->select('COUNT(t.id)')->from(TermTranslation::class, 't')->where('t.kind = :kind AND t.locale = :locale AND t.parentScope = :scope AND t.slug = :slug AND t.termId <> :id')
            ->setParameter('kind', $kind->value)->setParameter('locale', $locale)->setParameter('scope', $scope)->setParameter('slug', $slug)->setParameter('id', $exceptId);

        if (null !== $deletingId) {
            $query->andWhere('t.termId <> :deleting')->setParameter('deleting', $deletingId);
        }

        return 0 < (int) $query->getQuery()->getSingleScalarResult();
    }

    public function setParentScope(string $id, string $scope): void
    {
        $this->em->flush();
        $this->em->createQuery('UPDATE ' . TermTranslation::class . ' t SET t.parentScope = :scope WHERE t.termId = :id')->execute(['scope' => $scope, 'id' => $id]);
        $this->em->clear();
    }

    public function initialized(): bool
    {
        return null !== $this->em->find(FixtureLoad::class, Term::INITIALIZED);
    }

    public function initialize(): void
    {
        if (!$this->initialized()) {
            $this->em->persist(new FixtureLoad(Term::INITIALIZED));
            $this->em->flush();
        }
    }

    public function alias(string $locale, string $path, string $sourceType): ?string
    {
        $alias = $this->em->find(TermAlias::class, hash('sha256', $sourceType . ':' . $locale . ':' . $path));

        return $alias instanceof TermAlias && $alias->path === $path && $alias->locale === $locale && $alias->sourceType === $sourceType ? $alias->termId : null;
    }

    public function remember(TermAlias $alias): void
    {
        $this->em->flush();
        $this->em->createQuery('DELETE FROM ' . TermAlias::class . ' a WHERE a.id = :id')->execute(['id' => $alias->id]);
        $this->em->clear();
        $this->em->persist($alias);
        $this->em->flush();
    }

    public function forget(string $locale, string $path, string $sourceType): void
    {
        $this->em->createQuery('DELETE FROM ' . TermAlias::class . ' a WHERE a.locale = :locale AND a.path = :path AND a.sourceType = :source')->execute(['locale' => $locale, 'path' => $path, 'source' => $sourceType]);
        $this->em->clear();
    }

    public function removeAliases(string $id): void
    {
        $this->em->createQuery('DELETE FROM ' . TermAlias::class . ' a WHERE a.termId = :id')->execute(['id' => $id]);
        $this->em->clear();
    }

    public function redirectAliases(string $source, string $target): void
    {
        foreach ($this->em->getRepository(TermAlias::class)->findBy(['termId' => $source]) as $alias) {
            if (!$this->languages->allows($alias->locale)) {
                throw new Rejected(Rejection::NameConflict, members: ['locale' => $alias->locale, 'pageId' => $source]);
            }
        }
        $this->em->createQuery('UPDATE ' . TermAlias::class . " a SET a.termId = :target WHERE a.termId = :source AND a.sourceType IN ('tag', 'slug')")->execute(['source' => $source, 'target' => $target]);
        $this->em->clear();
    }
}
