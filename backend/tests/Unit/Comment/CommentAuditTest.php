<?php

declare(strict_types=1);

namespace App\Tests\Unit\Comment;

use App\Core\Comment\Application\CommentAudit;
use App\Core\Comment\Domain\AuthorKind;
use App\Core\Comment\Domain\Comment;
use App\Core\Comment\Domain\CommentStatus;
use App\Core\Shared\Application\Transaction;
use Monolog\Handler\TestHandler;
use Monolog\Logger;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class CommentAuditTest extends TestCase
{
    public function testAuditWaitsForCommitAndContainsOnlyIdentifiersAndStates(): void
    {
        $callbacks = new class() {
            /** @var list<callable> */
            private array $items = [];

            public function add(callable $callback): void
            {
                $this->items[] = $callback;
            }

            public function run(): void
            {
                foreach ($this->items as $callback) {
                    $callback();
                }
            }
        };
        $transaction = self::createStub(Transaction::class);
        $transaction->method('afterCommit')->willReturnCallback($callbacks->add(...));
        $handler = new TestHandler();
        $logger = new Logger('security', [$handler]);
        $audit = new CommentAudit($transaction, $logger);
        $now = new \DateTimeImmutable('2026-12-01T10:00:00Z');
        $comment = new Comment(
            'comment-id',
            'post-id',
            'Private post title',
            'en',
            null,
            AuthorKind::Guest,
            null,
            'Private name',
            'private@example.invalid',
            'Private message',
            'private-hash',
            CommentStatus::Pending,
            $now,
        );
        $comment->transition(CommentStatus::Pending, CommentStatus::Approved, $now, 'moderator');
        $audit->record($comment, CommentStatus::Pending);
        $audit->deleted($comment, 'moderator');
        $this->assertNoRecords($handler);

        $callbacks->run();
        $records = $handler->getRecords();
        self::assertCount(2, $records);
        self::assertSame([
            'event'   => 'comment_state_changed',
            'comment' => 'comment-id',
            'from'    => 'pending',
            'to'      => 'approved',
            'actor'   => 'moderator',
        ], $records[0]->context);
        self::assertSame([
            'event'   => 'comment_deleted',
            'comment' => 'comment-id',
            'from'    => 'approved',
            'to'      => null,
            'actor'   => 'moderator',
        ], $records[1]->context);
    }
    private function assertNoRecords(TestHandler $handler): void
    {
        self::assertSame([], $handler->getRecords());
    }
}
