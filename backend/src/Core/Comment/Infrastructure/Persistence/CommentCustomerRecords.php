<?php

declare(strict_types=1);

namespace App\Core\Comment\Infrastructure\Persistence;

use App\Core\Shared\Application\CustomerRecordSource;
use App\Core\Shared\Application\CustomerRecordSummary;
use App\Core\Shared\Infrastructure\Persistence\AddressMatch;
use App\Core\Shared\Infrastructure\Persistence\CustomerMatch;
use App\Core\Shared\Module\ModuleRegistry;
use Doctrine\DBAL\Connection;

/** The comments of a visitor under a customer's address; a comment of a signed-in account belongs to that account. */
final readonly class CommentCustomerRecords implements CustomerRecordSource
{
    public function __construct(private Connection $db)
    {
    }

    public function kind(): string
    {
        return 'comment';
    }

    public function module(): string
    {
        return ModuleRegistry::COMMENTS;
    }

    public function permission(): string
    {
        return 'comments.read';
    }

    public function recordsOf(string $address): ?CustomerRecordSummary
    {
        // What "All" of the comment list shows, which the line opens: spam has a view of its own and is not counted.
        $sql = 'SELECT COUNT(*) FROM (SELECT 1 AS hit FROM post_comment WHERE ' . AddressMatch::condition($this->db, 'author_email')
            . " AND author_kind = 'guest' AND status IN ('pending', 'approved') LIMIT " . self::COUNT_LIMIT . ') AS found';
        $total = (int) $this->db->fetchOne($sql, ['address' => $address]);

        return $total < 1 ? null : new CustomerRecordSummary($total, 'all');
    }

    public function ownerOf(string $id): ?array
    {
        return CustomerMatch::owner($this->db, "SELECT author_email AS email FROM post_comment WHERE id = ? AND author_kind = 'guest' AND status <> 'trash'", $id);
    }
}
