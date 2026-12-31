<?php

declare(strict_types=1);

namespace App\Tests\Unit\Comment;

use App\Core\Comment\Domain\AuthorKind;
use App\Core\Comment\Domain\Comment;
use App\Core\Comment\Domain\CommentStatus;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class CommentTest extends TestCase
{
    #[DataProvider('transitions')]
    public function testTransitionTable(CommentStatus $from, CommentStatus $target, bool $allowed): void
    {
        $comment = $this->comment($from);
        $before = $comment->statusAt();
        $now = $before->modify('+1 day');

        if (!$allowed) {
            try {
                $comment->transition($from, $target, $now, 'moderator');
                self::fail('An invalid transition must be refused.');
            } catch (\DomainException $failure) {
                self::assertSame('invalid_transition', $failure->getMessage());
                self::assertSame($from, $comment->status());
                self::assertSame($before, $comment->statusAt());
            }

            return;
        }
        $comment->transition($from, $target, $now, 'moderator');
        self::assertSame($target, $comment->status());
        self::assertSame($now, $comment->statusAt());
        self::assertSame('moderator', $comment->statusBy());
        self::assertSame(CommentStatus::Trash === $target ? $from : null, $comment->priorStatus());
    }

    /** @return iterable<string, array{CommentStatus, CommentStatus, bool}> */
    public static function transitions(): iterable
    {
        yield 'approve' => [CommentStatus::Pending, CommentStatus::Approved, true];

        yield 'unapprove' => [CommentStatus::Approved, CommentStatus::Pending, true];

        yield 'pending spam' => [CommentStatus::Pending, CommentStatus::Spam, true];

        yield 'approved spam' => [CommentStatus::Approved, CommentStatus::Spam, true];

        yield 'not spam' => [CommentStatus::Spam, CommentStatus::Pending, true];

        yield 'pending trash' => [CommentStatus::Pending, CommentStatus::Trash, true];

        yield 'approved trash' => [CommentStatus::Approved, CommentStatus::Trash, true];

        yield 'spam trash' => [CommentStatus::Spam, CommentStatus::Trash, true];

        yield 'no spam approval' => [CommentStatus::Spam, CommentStatus::Approved, false];

        yield 'no repeated approval' => [CommentStatus::Approved, CommentStatus::Approved, false];
    }

    public function testStaleStateChangesNeitherStatusNorAuditFields(): void
    {
        $comment = $this->comment(CommentStatus::Pending);
        $now = $comment->createdAt->modify('+1 day');

        try {
            $comment->transition(CommentStatus::Approved, CommentStatus::Trash, $now, 'moderator');
            self::fail('A stale state must be refused.');
        } catch (\DomainException $failure) {
            self::assertSame('state_conflict', $failure->getMessage());
        }
        self::assertSame(CommentStatus::Pending, $comment->status());
        self::assertSame($comment->createdAt, $comment->statusAt());
        self::assertNull($comment->statusBy());
        self::assertNull($comment->priorStatus());
    }

    #[DataProvider('restorations')]
    public function testRestoreKeepsSpamButNeverRepublishes(CommentStatus $from, CommentStatus $restored): void
    {
        $comment = $this->comment($from);
        $now = $comment->createdAt->modify('+1 day');
        $comment->transition($from, CommentStatus::Trash, $now, 'moderator');
        $restoreAt = $now->modify('+1 day');
        $comment->transition(CommentStatus::Trash, $restored, $restoreAt, 'moderator');

        self::assertSame($restored, $comment->status());
        self::assertSame($restoreAt, $comment->statusAt());
        self::assertNull($comment->priorStatus());
        self::assertNull($comment->editedAt());
    }

    /** @return iterable<string, array{CommentStatus, CommentStatus}> */
    public static function restorations(): iterable
    {
        yield 'pending' => [CommentStatus::Pending, CommentStatus::Pending];

        yield 'approved' => [CommentStatus::Approved, CommentStatus::Pending];

        yield 'spam starts a fresh window' => [CommentStatus::Spam, CommentStatus::Spam];
    }

    public function testAVisitorCannotCreateAnApprovedComment(): void
    {
        $this->expectException(\InvalidArgumentException::class);
        $this->submission(CommentStatus::Approved);
    }

    public function testTeamRepliesUseTheirKindAndStoreNoGuestAddress(): void
    {
        $comment = new Comment(
            'reply',
            'post',
            'Title',
            'en',
            'parent',
            AuthorKind::Team,
            null,
            'Site',
            null,
            'Thank you',
            hash('sha256', 'Thank you'),
            CommentStatus::Approved,
            new \DateTimeImmutable('2026-12-01T10:00:00Z'),
            'moderator',
        );

        self::assertSame(AuthorKind::Team, $comment->authorKind);
        self::assertNull($comment->authorEmail);
        self::assertNull($comment->accountId);
        self::assertSame('moderator', $comment->statusBy());
    }

    private function comment(CommentStatus $status): Comment
    {
        $comment = $this->submission(CommentStatus::Spam === $status ? $status : CommentStatus::Pending);

        if (CommentStatus::Approved === $status) {
            $comment->transition(CommentStatus::Pending, $status, $comment->createdAt, 'moderator');
        }

        return $comment;
    }

    private function submission(CommentStatus $status): Comment
    {
        return new Comment(
            'comment',
            'post',
            'Title',
            'en',
            null,
            AuthorKind::Guest,
            null,
            'Team',
            'guest@example.invalid',
            '<script>alert(1)</script>',
            hash('sha256', 'body'),
            $status,
            new \DateTimeImmutable('2026-12-01T10:00:00Z'),
        );
    }
}
