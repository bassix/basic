<?php

declare(strict_types=1);

namespace App\Core\Comment\Infrastructure\Persistence;

use App\Core\Comment\Application\CommentPage;
use App\Core\Comment\Application\Comments;
use App\Core\Comment\Application\PublicComment;
use App\Core\Comment\Domain\Comment;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Types\Types;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;

/** Count and paged threads share one query, leaving room for the post and module gates. */
final readonly class DoctrineComments implements Comments
{
    private const int SPAM_BATCH_SIZE = 200;
    private const array FIELDS = ['id', 'author_name', 'author_kind', 'created_at', 'edited_at', 'message', 'parent_id'];
    private const string VISIBLE = " FROM post_comment c WHERE c.post_id = ? AND c.locale = ? AND c.status = 'approved'"
        . ' AND (c.parent_id IS NULL OR EXISTS (SELECT 1 FROM post_comment p WHERE p.id = c.parent_id'
        . " AND p.status = 'approved' AND p.parent_id IS NULL AND p.post_id = c.post_id AND p.locale = c.locale))";

    public function __construct(private Connection $db, private EntityManagerInterface $em)
    {
    }

    public function publicPage(string $post, string $locale, int $page): CommentPage
    {
        if ($page < 1) {
            throw new NotFoundHttpException();
        }
        $countSql = 'SELECT COUNT(*) AS total,COALESCE(SUM(CASE WHEN c.parent_id IS NULL THEN 1 ELSE 0 END),0) AS roots';
        $countSql .= self::VISIBLE;
        $publicFields = $this->selectFields('c');
        $rootSql = 'SELECT ' . $publicFields . ',c.post_id,c.locale' . self::VISIBLE;
        $rootSql .= ' AND c.parent_id IS NULL ORDER BY c.created_at,c.id';
        $rootSql = $this->db->getDatabasePlatform()->modifyLimitQuery(
            $rootSql,
            CommentPage::THREADS_PER_PAGE,
            ($page - 1) * CommentPage::THREADS_PER_PAGE,
        );
        $replyFields = $this->selectFields('r', 'reply_');
        $sql = 'SELECT totals.total,totals.roots,' . $publicFields . ',' . $replyFields;
        $sql .= ' FROM (' . $countSql . ') totals LEFT JOIN (' . $rootSql . ') c ON 1 = 1';
        $sql .= " LEFT JOIN post_comment r ON r.parent_id = c.id AND r.status = 'approved'";
        $sql .= ' AND r.post_id = c.post_id AND r.locale = c.locale ORDER BY c.created_at,c.id,r.created_at,r.id';
        $values = [$post, $locale, $post, $locale];
        $types = [Types::STRING, Types::STRING, Types::STRING, Types::STRING];
        $rows = $this->db->fetchAllAssociative($sql, $values, $types);
        $total = (int) ($rows[0]['total'] ?? 0);
        $roots = (int) ($rows[0]['roots'] ?? 0);
        $pages = max(1, (int) ceil($roots / CommentPage::THREADS_PER_PAGE));

        $threads = [];
        $replies = [];

        foreach ($rows as $row) {
            if (null === $row['id']) {
                continue;
            }
            $id = (string) $row['id'];
            $threads[$id] = $row;

            if (null !== $row['reply_id']) {
                $reply = [];

                foreach (self::FIELDS as $field) {
                    $reply[$field] = $row['reply_' . $field];
                }
                $replies[$id][] = $this->publicComment($reply);
            }
        }
        $items = [];

        foreach ($threads as $id => $row) {
            $items[] = $this->publicComment($row, $replies[$id] ?? []);
        }

        return new CommentPage($total, $page, $pages, $items);
    }

    public function duplicate(string $post, string $hash, \DateTimeImmutable $since): bool
    {
        $sql = 'SELECT COUNT(*) FROM post_comment WHERE post_id = ? AND content_hash = ? AND created_at >= ?';
        $count = $this->db->fetchOne($sql, [$post, $hash, $since], [Types::STRING, Types::STRING, Types::DATETIME_IMMUTABLE]);

        return (int) $count > 0;
    }

    public function acceptsParent(string $parent, string $post, string $locale): bool
    {
        $sql = "SELECT COUNT(*) FROM post_comment WHERE id = ? AND post_id = ? AND locale = ? AND status = 'approved'"
            . ' AND parent_id IS NULL';
        $count = $this->db->fetchOne($sql, [$parent, $post, $locale], [Types::STRING, Types::STRING, Types::STRING]);

        return 1 === (int) $count;
    }

    public function add(Comment $comment): void
    {
        $this->em->persist($comment);
    }

    public function find(string $id): ?Comment
    {
        $reference = $this->em->getReference(Comment::class, $id);

        if ($reference instanceof Comment) {
            // Refresh cannot rewrite immutable timestamps; discard a worker's stale identity instead.
            $this->em->detach($reference);
        }

        return $this->em->find(Comment::class, $id);
    }

    public function oldSpam(\DateTimeImmutable $before): array
    {
        $sql = "SELECT id FROM post_comment WHERE status = 'spam' AND status_at < ? ORDER BY status_at,id";
        $sql = $this->db->getDatabasePlatform()->modifyLimitQuery($sql, self::SPAM_BATCH_SIZE);
        $ids = $this->db->fetchFirstColumn($sql, [$before], [Types::DATETIME_IMMUTABLE]);

        return array_map(static fn (mixed $id): string => (string) $id, $ids);
    }

    private function selectFields(string $alias, string $prefix = ''): string
    {
        $fields = array_map(
            static fn (string $field): string => $alias . '.' . $field . ' AS ' . $prefix . $field,
            self::FIELDS,
        );

        return implode(',', $fields);
    }

    /**
     * @param array<string, mixed> $row
     * @param list<PublicComment>  $replies
     */
    private function publicComment(array $row, array $replies = []): PublicComment
    {
        $created = new \DateTimeImmutable((string) $row['created_at'], new \DateTimeZone('UTC'));

        return new PublicComment(
            (string) $row['id'],
            (string) $row['author_name'],
            (string) $row['author_kind'],
            $created->format(\DATE_ATOM),
            null !== $row['edited_at'],
            (string) $row['message'],
            $replies,
        );
    }
}
