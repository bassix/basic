<?php

declare(strict_types=1);

namespace App\Core\Comment\Infrastructure\Persistence;

use App\Core\Comment\Application\CommentAdministration;
use App\Core\Comment\Application\Comments;
use App\Core\Comment\Domain\Comment;
use App\Core\Comment\Domain\CommentStatus;
use App\Core\Content\Application\CommentPost;
use App\Core\Content\Application\CommentPosts;
use App\Core\Shared\Application\AccountNames;
use App\Core\Shared\Application\CustomerFilter;
use App\Core\Shared\Application\CustomerFilters;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Domain\ComposedText;
use App\Core\Shared\Infrastructure\Persistence\CustomerMatch;
use App\Core\Shared\Module\ModuleRegistry;
use Doctrine\DBAL\Connection;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;

/**
 * Private projections never reuse the public DTO or its cache. Counts share the active filters.
 *
 * @phpstan-import-type AdminCommentItem from CommentAdministration
 * @phpstan-import-type AdminCommentPage from CommentAdministration
 * @phpstan-import-type AdminCommentThread from CommentAdministration
 */
final readonly class AdminCommentRead
{
    private const int DEFAULT_PAGE_SIZE = 20;

    public function __construct(
        private Connection $db,
        private Comments $comments,
        private CommentPosts $posts,
        private AccountNames $names,
        private CustomerFilters $customers,
    ) {
    }

    /** @param array<string, mixed> $query
     * @return AdminCommentPage
     */
    public function listing(array $query): array
    {
        $customer = $this->customers->read($query, ModuleRegistry::COMMENTS);
        $view = $query['view'] ?? ($customer instanceof CustomerFilter ? 'all' : 'pending');
        $views = [...array_column(CommentStatus::cases(), 'value'), 'all'];

        if (!\is_string($view) || !\in_array($view, $views, true)) {
            throw new Rejected(Rejection::Validation);
        }
        [$where, $values] = $this->filters($query);

        if ($customer instanceof CustomerFilter) {
            $where .= " AND c.author_kind = 'guest' AND " . CustomerMatch::condition($this->db, 'c.author_email', ':customer', null === $customer->member ? null : static fn (): string => ':member');
            $values += $customer->parameters();
        }
        $counts = array_fill_keys($views, 0);
        $sql = 'SELECT c.status,COUNT(*) AS total FROM post_comment c WHERE ' . $where . ' GROUP BY c.status';

        foreach ($this->db->fetchAllAssociative($sql, $values) as $row) {
            $counts[(string) $row['status']] = (int) $row['total'];
        }
        $counts['all'] = $counts['pending'] + $counts['approved'];
        $total = $counts[$view];
        $size = $this->number($query['pageSize'] ?? self::DEFAULT_PAGE_SIZE, 100);
        $pages = max(1, (int) ceil($total / $size));
        $page = min($this->number($query['page'] ?? 1, 1000000), $pages);
        $where .= 'all' === $view ? " AND c.status IN ('pending','approved')" : ' AND c.status = :status';

        if ('all' !== $view) {
            $values['status'] = $view;
        }
        $sql = 'SELECT c.id FROM post_comment c WHERE ' . $where . ' ORDER BY c.created_at DESC,c.id DESC';
        $sql = $this->db->getDatabasePlatform()->modifyLimitQuery($sql, $size, ($page - 1) * $size);
        $items = [];

        foreach ($this->db->fetchFirstColumn($sql, $values) as $id) {
            $items[] = $this->item($this->find((string) $id));
        }

        return ['items' => $items, 'total' => $total, 'page' => $page, 'pages' => $pages, 'counts' => $counts];
    }

    /** @return AdminCommentThread */
    public function detail(string $id): array
    {
        $comment = $this->find($id);
        $root = $comment->parentId ?? $comment->id;
        $sql = 'SELECT id FROM post_comment WHERE (id = ? OR parent_id = ?) AND post_id = ? AND locale = ?';
        $sql .= ' ORDER BY created_at,id';
        $thread = [];

        foreach ($this->db->fetchFirstColumn($sql, [$root, $root, $comment->postId, $comment->locale]) as $threadId) {
            $thread[] = $this->item($this->find((string) $threadId));
        }

        return ['comment' => $this->item($comment), 'thread' => $thread];
    }

    private function find(string $id): Comment
    {
        $comment = $this->comments->find($id);

        return $comment instanceof Comment ? $comment : throw new NotFoundHttpException();
    }

    /** @return AdminCommentItem */
    private function item(Comment $comment): array
    {
        $post = $this->posts->find($comment->postId, $comment->locale);
        $parent = null === $comment->parentId ? null : $this->comments->find($comment->parentId);

        return [
            'id'         => $comment->id,
            'status'     => $comment->status()->value,
            'name'       => $comment->authorName,
            'email'      => $comment->authorEmail,
            'kind'       => $comment->authorKind->value,
            'accountId'  => $comment->accountId,
            'message'    => $comment->message,
            'parentName' => $parent instanceof Comment ? $parent->authorName : null,
            'post'       => $comment->postId,
            'postTitle'  => $post->title ?? $comment->postTitle,
            'address'    => $post?->address,
            'postGone'   => !$post instanceof CommentPost,
            'locale'     => $comment->locale,
            'createdAt'  => $comment->createdAt->format(\DATE_ATOM),
            'statusAt'   => $comment->statusAt()->format(\DATE_ATOM),
            'statusBy'   => null === $comment->statusBy() ? null : $this->names->name($comment->statusBy()),
        ];
    }

    /** @param array<string, mixed> $query
     * @return array{string, array<string, string>}
     */
    private function filters(array $query): array
    {
        $where = '1 = 1';
        $values = [];

        foreach (['language' => 'locale', 'author' => 'author_kind', 'post' => 'post_id'] as $key => $column) {
            $value = $query[$key] ?? '';

            if (!\is_string($value) || mb_strlen($value) > 60) {
                throw new Rejected(Rejection::Validation);
            }

            if ('' !== $value) {
                $where .= ' AND c.' . $column . ' = :' . $key;
                $values[$key] = $value;
            }
        }
        $search = $query['search'] ?? '';

        if (!\is_string($search) || mb_strlen($search) > 200) {
            throw new Rejected(Rejection::Validation);
        }

        if ('' !== trim($search)) {
            $needle = '%' . str_replace(['!', '%', '_'], ['!!', '!%', '!_'], mb_strtolower(ComposedText::of(trim($search)))) . '%';
            $parts = [];

            foreach (['author_name', 'author_email', 'message'] as $index => $column) {
                $parts[] = 'LOWER(c.' . $column . ') LIKE :search' . $index . " ESCAPE '!'";
                $values['search' . $index] = $needle;
            }
            $where .= ' AND (' . implode(' OR ', $parts) . ')';
        }

        return [$where, $values];
    }

    private function number(mixed $value, int $max): int
    {
        $valid = (\is_string($value) || \is_int($value)) && 1 === preg_match('/^[1-9][0-9]{0,6}$/D', (string) $value);

        if (!$valid || (int) $value > $max) {
            throw new Rejected(Rejection::Validation);
        }

        return (int) $value;
    }
}
