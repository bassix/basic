<?php

declare(strict_types=1);

namespace App\Core\Comment\Application;

use App\Core\Comment\Domain\Comment;
use App\Core\Comment\Domain\CommentStatus;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Transaction;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\Lock\LockFactory;

/** Automatic retention moves spam to trash; it never erases a row or address. */
final readonly class TrashOldSpam
{
    private const int RETENTION_DAYS = 30;

    public function __construct(
        private Comments $comments,
        private Clock $clock,
        private Transaction $transaction,
        private CommentAudit $audit,
        #[Autowire(service: 'app.limiter_lock_factory')]
        private LockFactory $locks,
    ) {
    }

    public function __invoke(): int
    {
        $lock = $this->locks->createLock(SubmitComment::LOCK, SubmitComment::LOCK_TTL);

        if (!$lock->acquire()) {
            return 0;
        }

        try {
            $before = $this->clock->now()->modify('-' . self::RETENTION_DAYS . ' days');

            return $this->transaction->runWriting(function () use ($before): int {
                $moved = 0;

                foreach ($this->comments->oldSpam($before) as $id) {
                    $comment = $this->comments->find($id);
                    $eligible = $comment instanceof Comment
                        && CommentStatus::Spam === $comment->status()
                        && $comment->statusAt() < $before;

                    if ($eligible) {
                        $comment->transition(CommentStatus::Spam, CommentStatus::Trash, $this->clock->now(), null);
                        $this->audit->record($comment, CommentStatus::Spam);
                        ++$moved;
                    }
                }

                return $moved;
            });
        } finally {
            $lock->release();
        }
    }
}
