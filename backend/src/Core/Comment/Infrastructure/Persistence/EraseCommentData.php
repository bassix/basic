<?php

declare(strict_types=1);

namespace App\Core\Comment\Infrastructure\Persistence;

use App\Core\Comment\Infrastructure\CommentNotices;
use App\Core\Shared\Application\ModuleDataEraser;
use App\Core\Shared\Application\Transaction;
use App\Core\Shared\Module\ModuleRegistry;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\ParameterType;

final readonly class EraseCommentData implements ModuleDataEraser
{
    public function __construct(private Connection $db, private Transaction $transaction, private CommentNotices $notices)
    {
    }

    public function erase(string $module, string $type, string $key): bool
    {
        if (ModuleRegistry::COMMENTS !== $module || 'comments' !== $type) {
            return false;
        }
        $this->transaction->runWriting(function () use ($key): void {
            $this->db->executeStatement('UPDATE post_comment SET parent_id = NULL WHERE parent_id = ?', [$key], [ParameterType::STRING]);
            $this->notices->forget([$key]);
            $this->db->delete('post_comment', ['id' => $key], ['id' => ParameterType::STRING]);
        });

        return true;
    }
}
