<?php

declare(strict_types=1);

namespace App\Tests\Integration\Comment;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Comment\Application\CommentAudit;
use App\Core\Comment\Application\Comments;
use App\Core\Comment\Application\TrashOldSpam;
use App\Core\Comment\Domain\CommentStatus;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Transaction;
use App\Tests\Support\CommentApiFixture;
use Doctrine\ORM\EntityManagerInterface;
use Monolog\Handler\TestHandler;
use PHPUnit\Framework\Attributes\Group;

#[Group('critical')]
#[Group('content-v4')]
final class SpamRetentionTest extends ApiTestCase
{
    use CommentApiFixture;

    public function testOnlyOldSpamMovesToTrashAndARestoreRestartsItsThirtyDays(): void
    {
        $container = self::getContainer();
        $now = $container->get(Clock::class)->now();
        $old = $this->comment('Retained spam canary', CommentStatus::Spam, at: $now->modify('-31 days'));
        $boundary = $this->comment('Boundary spam', CommentStatus::Spam, at: $now->modify('-30 days'));
        $pending = $this->comment('Old pending', at: $now->modify('-60 days'));
        $approved = $this->comment('Old approved', CommentStatus::Approved, at: $now->modify('-60 days'));
        $trashed = $this->comment('Old trash', CommentStatus::Trash, at: $now->modify('-60 days'));
        $trash = $container->get(TrashOldSpam::class);
        self::assertSame(1, $trash());
        $old = $container->get(Comments::class)->find($old->id);
        self::assertNotNull($old);
        self::assertSame(5, (int) $this->db->fetchOne('SELECT COUNT(*) FROM post_comment'));
        self::assertSame(CommentStatus::Trash, $old->status());
        self::assertSame(CommentStatus::Spam, $old->priorStatus());
        self::assertSame(CommentStatus::Spam, $boundary->status());
        self::assertSame(CommentStatus::Pending, $pending->status());
        self::assertSame(CommentStatus::Approved, $approved->status());
        self::assertSame(CommentStatus::Trash, $trashed->status());
        self::assertSame('Retained spam canary', $this->db->fetchOne('SELECT message FROM post_comment WHERE id = ?', [$old->id]));
        $logs = $container->get('monolog.handler.main');
        self::assertInstanceOf(TestHandler::class, $logs);
        $events = array_values(array_filter(
            $logs->getRecords(),
            static fn (\Monolog\LogRecord $r): bool => 'comment_state_changed' === ($r->context['event'] ?? null),
        ));
        self::assertCount(1, $events);
        self::assertSame('spam', $events[0]->context['from']);
        self::assertSame('trash', $events[0]->context['to']);
        self::assertStringNotContainsString('canary', json_encode($events, \JSON_THROW_ON_ERROR));
        $container->get(Transaction::class)->run(function () use ($old, $now, $container): void {
            $old->transition(CommentStatus::Trash, CommentStatus::Spam, $now, 'moderator');
            $container->get(CommentAudit::class)->record($old, CommentStatus::Trash);
        });
        self::assertSame(0, $trash());
        self::assertSame('spam', $this->db->fetchOne('SELECT status FROM post_comment WHERE id = ?', [$old->id]));
        $em = $container->get(EntityManagerInterface::class);
        $em->clear();
        self::assertSame(5, (int) $this->db->fetchOne('SELECT COUNT(*) FROM post_comment'));
    }
}
