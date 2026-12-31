<?php

declare(strict_types=1);

namespace App\Core\Comment\Application;

use App\Core\Comment\Domain\Comment;
use App\Core\Comment\Domain\CommentStatus;
use App\Core\Shared\Application\Transaction;
use Psr\Log\LoggerInterface;

/** Schedule only committed transitions; personal data never enters the security channel. */
final readonly class CommentAudit
{
    public function __construct(private Transaction $transaction, private LoggerInterface $securityLogger)
    {
    }

    public function record(Comment $comment, ?CommentStatus $from): void
    {
        $context = [
            'event'   => 'comment_state_changed',
            'comment' => $comment->id,
            'from'    => $from?->value,
            'to'      => $comment->status()->value,
            'actor'   => $comment->statusBy(),
        ];
        $this->transaction->afterCommit(fn () => $this->securityLogger->info('Comment state changed.', $context));
    }

    public function deleted(Comment $comment, ?string $actor): void
    {
        $context = [
            'event'   => 'comment_deleted',
            'comment' => $comment->id,
            'from'    => $comment->status()->value,
            'to'      => null,
            'actor'   => $actor,
        ];
        $this->transaction->afterCommit(fn () => $this->securityLogger->info('Comment deleted.', $context));
    }
}
