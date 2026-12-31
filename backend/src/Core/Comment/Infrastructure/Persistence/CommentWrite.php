<?php

declare(strict_types=1);

namespace App\Core\Comment\Infrastructure\Persistence;

use App\Core\Comment\Application\SubmitComment;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\Transaction;
use App\Core\Shared\Infrastructure\Persistence\Contention;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\Lock\Exception\ExceptionInterface;
use Symfony\Component\Lock\LockFactory;

/** Moderation takes the comment fence before a writing transaction (R-95-34), never a read-to-write upgrade. */
final readonly class CommentWrite
{
    private const int RETRY_AFTER_SECONDS = 1;

    public function __construct(
        private Transaction $transaction,
        #[Autowire(service: 'app.limiter_lock_factory')]
        private LockFactory $locks,
    ) {
    }

    /**
     * @template T
     *
     * @param callable(): T $work
     *
     * @return T
     */
    public function run(callable $work): mixed
    {
        $lock = $this->locks->createLock(SubmitComment::LOCK, SubmitComment::LOCK_TTL);

        try {
            if (!$lock->acquire()) {
                throw new Rejected(Rejection::StoreUnavailable, self::RETRY_AFTER_SECONDS);
            }

            try {
                return $this->transaction->runWriting($work);
            } finally {
                $lock->release();
            }
        } catch (\Throwable $error) {
            throw $error instanceof ExceptionInterface || Contention::in($error) ? new Rejected(Rejection::StoreUnavailable, self::RETRY_AFTER_SECONDS) : $error;
        }
    }
}
