<?php

declare(strict_types=1);

namespace App\Core\Blog\Infrastructure\Persistence;

use App\Core\Blog\Application\BlogRepository;
use App\Core\Blog\Application\LanguageStateStore;
use App\Core\Blog\Application\PostQuery;
use App\Core\Blog\Domain\Post;
use App\Core\Blog\Domain\PostCategory;
use App\Core\Blog\Domain\PostTag;
use App\Core\Blog\Domain\PostTranslation;
use App\Core\Blog\Domain\TaxonomyType;
use App\Core\Blog\Domain\Term;
use App\Core\Blog\Domain\TermTranslation;
use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Domain\ComposedText;
use App\Core\Shared\Module\ModuleRegistry;
use Doctrine\DBAL\Types\Types;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\QueryBuilder;

final readonly class DoctrineBlogRepository implements BlogRepository
{
    public function __construct(private EntityManagerInterface $em, private LanguageStateStore $states, private ?ModuleGate $modules = null)
    {
    }

    public function post(string $id): ?Post
    {
        $post = $this->em->find(Post::class, $id);

        return $post instanceof Post && ('page' === $post->kind || false !== $this->modules?->isActive(ModuleRegistry::BLOG)) ? $post : null;
    }

    public function lockPostVersion(string $id, int $version): bool
    {
        $db = $this->em->getConnection();

        if (!$db->isTransactionActive()) {
            throw new \LogicException('Post cleanup requires a writing transaction.');
        }
        // Taxonomy reassignment increments the post version without the route fence.
        // SQLite already holds the writer lock. Server engines need a current read.
        $query = $db->createQueryBuilder()->select('version')->from('blog_post')->where('id = :id')->setParameter('id', $id);

        if (!$db->getDatabasePlatform() instanceof \Doctrine\DBAL\Platforms\SQLitePlatform) {
            $query->forUpdate();
        }
        $current = $query->executeQuery()->fetchOne();

        return false !== $current && (int) $current === $version;
    }

    public function isTrashed(string $id): bool
    {
        return 0 < (int) $this->em->createQuery('SELECT COUNT(p.id) FROM ' . Post::class . ' p WHERE p.id = :id AND p.trashed = true')->setParameter('id', $id)->getSingleScalarResult();
    }
    public function outsidePeriod(\DateTimeImmutable $now): array
    {
        return array_column($this->em->createQuery('SELECT p.id FROM ' . Post::class . ' p WHERE p.trashed = true OR p.visibleFrom > :now OR p.visibleUntil <= :now')->setParameter('now', $now)->getScalarResult(), 'id');
    }
    public function term(string $id): ?Term
    {
        return $this->em->find(Term::class, $id);
    }
    public function postTranslations(string $id): array
    {
        return $this->em->getRepository(PostTranslation::class)->findBy(['postId' => $id], ['locale' => 'ASC']);
    }
    public function termTranslations(string $id): array
    {
        return $this->em->getRepository(TermTranslation::class)->findBy(['termId' => $id], ['locale' => 'ASC']);
    }
    public function index(string $search, ?string $status, ?string $language, \DateTimeImmutable $now, int $limit, ?string $kind = null, ?array $excludeIds = null, ?string $tag = null, ?string $publicationDirection = null): array
    {
        $q = $this->em->createQueryBuilder()->select('p')->from(Post::class, 'p')->orderBy('p.updatedAt', 'DESC')->addOrderBy('p.id', 'DESC')->setMaxResults($limit);

        if (null !== $publicationDirection) {
            $q->addSelect('CASE WHEN p.publishedAt IS NULL THEN 1 ELSE 0 END AS HIDDEN publication_missing')->orderBy('publication_missing', 'ASC')->addOrderBy('p.publishedAt', 'asc' === $publicationDirection ? 'ASC' : 'DESC')->addOrderBy('p.id', 'DESC');
        }

        if (false === $this->modules?->isActive(ModuleRegistry::BLOG)) {
            $q->andWhere("p.kind = 'page'");
        }

        if ('' !== $search) {
            $search = ComposedText::of($search);
            // LOWER() folds case on every engine; the typed, upper and title-case spellings also cover SQLite, whose LOWER and LIKE only fold ASCII.
            $variants = array_values(array_unique([$search, mb_strtoupper($search, 'UTF-8'), mb_convert_case($search, \MB_CASE_TITLE, 'UTF-8')]));
            $any = ['LOWER(m.title) LIKE :needleLower ESCAPE \'!\'', 'LOWER(m.excerpt) LIKE :needleLower ESCAPE \'!\'', 'LOWER(m.bodyMarkdown) LIKE :needleLower ESCAPE \'!\''];
            $q->setParameter('needleLower', $this->like(mb_strtolower($search, 'UTF-8')));

            foreach ($variants as $i => $variant) {
                foreach (['title', 'excerpt', 'bodyMarkdown'] as $field) {
                    $any[] = 'm.' . $field . ' LIKE :needle' . $i . ' ESCAPE \'!\'';
                }
                $q->setParameter('needle' . $i, $this->like($variant));
            }
            $matches = $this->em->createQueryBuilder()->select('1')->from(PostTranslation::class, 'm')->where('m.postId = p.id AND (' . implode(' OR ', $any) . ')');
            $q->andWhere($q->expr()->exists($matches->getDQL()));
        }

        if (null !== $tag) {
            $q->innerJoin(PostTag::class, 'tag', 'WITH', 'tag.postId = p.id AND tag.termId = :tag')->innerJoin(Term::class, 'selectedTag', 'WITH', 'selectedTag.id = tag.termId AND selectedTag.trashed = false')->andWhere("p.kind = 'post'")->setParameter('tag', $tag);
        }

        if (null !== $kind) {
            $q->andWhere('p.kind = :kind')->setParameter('kind', $kind);
        }

        foreach (array_chunk($excludeIds ?? [], 500) as $i => $chunk) {
            $q->andWhere('p.id NOT IN (:excluded' . $i . ')')->setParameter('excluded' . $i, $chunk);
        }

        if (null !== $language) {
            $has = $this->em->createQueryBuilder()->select('1')->from(PostTranslation::class, 'lang_t')->where('lang_t.postId = p.id AND lang_t.locale = :language');
            $q->andWhere($q->expr()->exists($has->getDQL()))->setParameter('language', $language);
        }

        $q->andWhere('p.trashed = :trashed')->setParameter('trashed', 'trash' === $status, Types::BOOLEAN);

        if (null !== $status && 'trash' !== $status) {
            $this->inState($q, $status, $now);
        }

        return array_values($q->getQuery()->getResult());
    }

    public function languagesOf(array $ids): array
    {
        $result = [];

        foreach (array_chunk($ids, 500) as $chunk) {
            $rows = $this->em->createQuery('SELECT t.postId AS postId, t.locale AS locale, t.title AS title, t.slug AS slug FROM ' . PostTranslation::class . ' t WHERE t.postId IN (:ids) ORDER BY t.locale ASC')->setParameter('ids', $chunk)->getArrayResult();

            foreach ($rows as $row) {
                $result[(string) $row['postId']][] = ['locale' => (string) $row['locale'], 'title' => (string) $row['title'], 'slug' => (string) $row['slug']];
            }
        }

        return $result;
    }

    public function publicationDates(array $ids): array
    {
        $dates = [];

        foreach (array_chunk(array_values(array_unique($ids)), 500) as $chunk) {
            $rows = $this->em->createQuery('SELECT p.id AS id, p.kind AS kind, p.publishedAt AS publishedAt FROM ' . Post::class . ' p WHERE p.id IN (:ids)')->setParameter('ids', $chunk)->getArrayResult();

            foreach ($rows as $row) {
                $dates[(string) $row['id']] = 'post' === $row['kind'] && $row['publishedAt'] instanceof \DateTimeImmutable ? $row['publishedAt'] : null;
            }
        }

        return $dates;
    }

    public function terms(TaxonomyType $kind = TaxonomyType::Category): array
    {
        return $this->em->getRepository(Term::class)->findBy(['kind' => $kind], ['sortOrder' => 'ASC', 'id' => 'ASC']);
    }
    public function translation(string $locale, string $slug): ?PostTranslation
    {
        return $this->em->getRepository(PostTranslation::class)->findOneBy(['locale' => $locale, 'slug' => $slug]);
    }

    public function posts(?\DateTimeImmutable $publicAt, ?string $locale, ?string $category, int $offset, int $limit): array
    {
        return $this->query($publicAt, $locale, $category)->select('p')->orderBy('p.publishedAt', 'DESC')->addOrderBy('p.id', 'DESC')->setFirstResult($offset)->setMaxResults($limit)->getQuery()->getResult();
    }

    public function countPosts(?\DateTimeImmutable $publicAt, ?string $locale, ?string $category): int
    {
        return (int) $this->query($publicAt, $locale, $category)->select('COUNT(p.id)')->getQuery()->getSingleScalarResult();
    }

    public function search(PostQuery $query): array
    {
        $q = $this->query($query->publicAt, $query->locale, null, !$query->publicAt instanceof \DateTimeImmutable && 'trash' === $query->status);

        if ('' !== $query->search) {
            $matches = $this->em->createQueryBuilder()->select('1')->from(PostTranslation::class, 'post_search')
                ->where("post_search.postId = p.id AND post_search.searchText LIKE :postSearch ESCAPE '!'");

            if (null !== $query->locale) {
                $matches->andWhere('post_search.locale = :postSearchLocale');
                $q->setParameter('postSearchLocale', $query->locale);
            }
            $q->andWhere($q->expr()->exists($matches->getDQL()))
                ->setParameter('postSearch', '%' . strtr($query->search, ['!' => '!!', '%' => '!%', '_' => '!_']) . '%');
        }

        if (null !== $query->categoryIds) {
            if ([] === $query->categoryIds) {
                $q->andWhere('1 = 0');
            } else {
                $members = $this->em->createQueryBuilder()->select('1')->from(PostCategory::class, 'category_member')->where('category_member.postId = p.id AND category_member.termId IN (:categories)');
                $q->andWhere($q->expr()->exists($members->getDQL()))->setParameter('categories', $query->categoryIds);
            }
        }

        foreach (array_chunk($query->excludeIds ?? [], 500) as $i => $chunk) {
            $q->andWhere('p.id NOT IN (:hidden' . $i . ')')->setParameter('hidden' . $i, $chunk);
        }

        if (null !== $query->tagId) {
            $members = $this->em->createQueryBuilder()->select('1')->from(PostTag::class, 'tag_member')->where('tag_member.postId = p.id AND tag_member.termId = :tag');
            $q->andWhere($q->expr()->exists($members->getDQL()))->setParameter('tag', $query->tagId);
        }

        if (null !== $query->status && 'trash' !== $query->status) {
            $this->inState($q, $query->status, $query->now);
        }
        $count = (int) (clone $q)->select('COUNT(p.id)')->getQuery()->getSingleScalarResult();
        $items = $q->select('p')->orderBy('p.publishedAt', 'DESC')->addOrderBy('p.id', 'DESC')->setFirstResult($query->offset)->setMaxResults($query->limit)->getQuery()->getResult();

        return ['items' => $items, 'total' => $count];
    }

    public function slugUsed(string $kind, string $locale, string $slug, string $exceptId): bool
    {
        $post = 'posts' === $kind;
        $q = $this->em->createQueryBuilder()->select('COUNT(t.id)')->from($post ? PostTranslation::class : TermTranslation::class, 't');

        if (!$post) {
            $q->andWhere('t.kind = :kind AND t.parentScope = :scope')->setParameter('kind', 'tags' === $kind ? TaxonomyType::Tag->value : TaxonomyType::Category->value)->setParameter('scope', 'root');
        }

        if (0 < (int) $q->andWhere('t.locale = :locale AND t.slug = :slug')->andWhere($post ? 't.postId <> :id' : 't.termId <> :id')->setParameter('locale', $locale)->setParameter('slug', $slug)->setParameter('id', $exceptId)->getQuery()->getSingleScalarResult()) {
            return true;
        }

        // R-32-35: the slug of a published snapshot, or of a scheduled one (the draft that goes live), stays reserved while the live row is renamed (idx_content_snapshot_slug).
        return $post && false !== $this->em->getConnection()->fetchOne("SELECT 1 FROM content_snapshot n JOIN content_language_state s ON s.content_id = n.content_id AND s.locale = n.locale WHERE n.locale = ? AND n.slug = ? AND s.content_id <> ? AND ((s.state = 'published' AND n.id = s.published_snapshot_id) OR (s.state = 'scheduled' AND n.id IN (s.published_snapshot_id, s.draft_snapshot_id))) LIMIT 1", [$locale, $slug, $exceptId]);
    }

    public function savePost(Post $post, array $translations, ?int $expectedVersion = null): void
    {
        if (null !== $expectedVersion) {
            // Claim this version atomically before replacing the immutable snapshot and its translations.
            $changed = $this->em->createQuery('UPDATE ' . Post::class . ' p SET p.version = :next WHERE p.id = :id AND p.version = :expected')
                ->execute(['next' => $post->version, 'id' => $post->id, 'expected' => $expectedVersion]);

            if (1 !== $changed) {
                throw new Rejected(Rejection::VersionConflict);
            }
        }
        $this->deletePost($post->id);
        $this->em->persist($post);

        foreach ($post->categoryIds as $id) {
            $this->em->persist(new PostCategory($post->id, $id));
        }

        foreach ($post->tagIds as $id) {
            $this->em->persist(new PostTag($post->id, $id));
        }

        foreach ($translations as $translation) {
            $this->em->persist($translation);
        }
        $this->em->flush();
    }

    public function trash(Post $post, bool $trashed, \DateTimeImmutable $now): void
    {
        $q = $this->em->createQueryBuilder()->update(Post::class, 'p')
            ->set('p.trashed', ':trashed')->set('p.version', ':next')->set('p.updatedAt', ':now')
            ->where('p.id = :id AND p.version = :expected')
            ->setParameter('trashed', $trashed, Types::BOOLEAN)->setParameter('next', $post->version + 1)
            ->setParameter('now', $now, Types::DATETIME_IMMUTABLE)->setParameter('id', $post->id)->setParameter('expected', $post->version);

        if (!$trashed) {
            $q->set('p.status', "'draft'")->set('p.publishedAt', 'NULL')->set('p.visibleFrom', 'NULL')->set('p.visibleUntil', 'NULL');
        }

        if (1 !== $q->getQuery()->execute()) {
            throw new Rejected(Rejection::VersionConflict);
        }
        $this->em->clear();
    }

    public function saveTerm(Term $term, array $translations): void
    {
        $this->deleteTerm($term->id);
        $this->em->persist($term);

        foreach ($translations as $translation) {
            $this->em->persist($translation);
        }
        $this->em->flush();
    }

    public function deletePost(string $id): void
    {
        $this->em->createQuery('DELETE FROM ' . PostTranslation::class . ' t WHERE t.postId = :id')->execute(['id' => $id]);
        $this->em->createQuery('DELETE FROM ' . PostCategory::class . ' c WHERE c.postId = :id')->execute(['id' => $id]);
        $this->em->createQuery('DELETE FROM ' . PostTag::class . ' t WHERE t.postId = :id')->execute(['id' => $id]);
        $this->em->createQuery('DELETE FROM ' . Post::class . ' p WHERE p.id = :id')->execute(['id' => $id]);
        // Bulk DQL does not synchronize the identity map; immutable snapshots must be reloaded after a write.
        $this->em->clear();
    }

    public function trashTerm(string $id, bool $trashed): void
    {
        $this->em->createQuery('UPDATE ' . Term::class . ' t SET t.trashed = :trashed WHERE t.id = :id')->setParameter('trashed', $trashed, Types::BOOLEAN)->setParameter('id', $id)->execute();
        $this->em->clear();
    }

    public function deleteTerm(string $id): void
    {
        $this->em->createQuery('DELETE FROM ' . TermTranslation::class . ' t WHERE t.termId = :id')->execute(['id' => $id]);
        $this->em->createQuery('DELETE FROM ' . Term::class . ' t WHERE t.id = :id')->execute(['id' => $id]);
        $this->em->clear();
    }

    public function termInUse(string $id): bool
    {
        return 0 < $this->em->getRepository(PostCategory::class)->count(['termId' => $id]);
    }

    /** The same decision as `Post::publicationState()`. */
    private function inState(QueryBuilder $q, string $status, \DateTimeImmutable $at): void
    {
        $waiting = \in_array($status, ['scheduled', 'published'], true) ? $this->states->waiting($at) : [];
        $public = "p.status = 'published' AND p.publishedAt <= :at AND (p.visibleFrom IS NULL OR p.visibleFrom <= :at) AND (p.visibleUntil IS NULL OR p.visibleUntil > :at)";
        $q->andWhere(match ($status) {
            'draft'     => "p.status = 'draft'",
            'scheduled' => "(p.status = 'published' AND (p.publishedAt > :at OR p.visibleFrom > :at))" . ([] === $waiting ? '' : " OR ({$public} AND p.id IN (:waiting))"),
            'published' => $public . ([] === $waiting ? '' : ' AND p.id NOT IN (:waiting)'),
            'expired'   => "p.status = 'published' AND p.publishedAt <= :at AND (p.visibleFrom IS NULL OR p.visibleFrom <= :at) AND p.visibleUntil <= :at",
            default     => throw new Rejected(Rejection::InvalidRequest),
        });

        if ('draft' !== $status) {
            $q->setParameter('at', $at);
        }

        if ([] !== $waiting) {
            $q->setParameter('waiting', $waiting);
        }
    }

    private function like(string $text): string
    {
        return '%' . strtr($text, ['!' => '!!', '%' => '!%', '_' => '!_']) . '%';
    }

    private function query(?\DateTimeImmutable $publicAt, ?string $locale, ?string $category, bool $trashed = false): QueryBuilder
    {
        $q = $this->em->createQueryBuilder()->from(Post::class, 'p')->where('p.trashed = :trashed')->setParameter('trashed', $trashed, Types::BOOLEAN);

        if (false === $this->modules?->isActive(ModuleRegistry::BLOG)) {
            $q->andWhere("p.kind = 'page'");
        }

        if ($publicAt instanceof \DateTimeImmutable) {
            $q->andWhere('p.kind = :kind AND p.status = :status AND p.publishedAt <= :now AND (p.visibleFrom IS NULL OR p.visibleFrom <= :now) AND (p.visibleUntil IS NULL OR p.visibleUntil > :now)')->setParameter('kind', 'post')->setParameter('status', 'published')->setParameter('now', $publicAt);
        }

        if (null !== $locale) {
            $q->innerJoin(PostTranslation::class, 't', 'WITH', 't.postId = p.id AND t.locale = :locale')->setParameter('locale', $locale);
        }

        if (null !== $category) {
            $q->innerJoin(PostCategory::class, 'c', 'WITH', 'c.postId = p.id AND c.termId = :category')->setParameter('category', $category);
        }

        return $q;
    }
}
