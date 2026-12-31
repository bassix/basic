<?php

declare(strict_types=1);

namespace App\Core\Comment\Domain;

use App\Core\Shared\Domain\ComposedText;

/**
 * One immutable submission, independent of the post's lifetime. No IP or user agent is retained.
 * Publication also requires an approved parent and a public post; it is never an entity-only decision.
 */
class Comment
{
    public readonly string $authorName;

    private ?CommentStatus $priorStatus = null;
    private \DateTimeImmutable $statusAt;
    private ?\DateTimeImmutable $editedAt = null;

    public function __construct(
        public readonly string $id,
        public readonly string $postId,
        public readonly string $postTitle,
        public readonly string $locale,
        public readonly ?string $parentId,
        public readonly AuthorKind $authorKind,
        public readonly ?string $accountId,
        string $authorName,
        public readonly ?string $authorEmail,
        public readonly string $message,
        public readonly string $contentHash,
        private CommentStatus $status,
        public readonly \DateTimeImmutable $createdAt,
        private ?string $statusBy = null,
    ) {
        $guest = AuthorKind::Guest === $authorKind;
        $customer = AuthorKind::Customer === $authorKind;
        // Preserve legacy post and account snapshots exactly. CommentInput already normalizes typed nicknames.
        $this->authorName = $guest ? ComposedText::bounded($authorName, 100) : $authorName;
        $invalidIdentity = $guest !== (null !== $authorEmail) || $customer !== (null !== $accountId);
        $initialStatus = AuthorKind::Team === $authorKind
            ? CommentStatus::Approved === $status
            : \in_array($status, [CommentStatus::Pending, CommentStatus::Spam], true);

        if ($invalidIdentity || !$initialStatus) {
            throw new \InvalidArgumentException('Invalid comment submission.');
        }
        $this->statusAt = $createdAt;
    }

    public function status(): CommentStatus
    {
        return $this->status;
    }

    public function priorStatus(): ?CommentStatus
    {
        return $this->priorStatus;
    }

    public function statusAt(): \DateTimeImmutable
    {
        return $this->statusAt;
    }

    public function statusBy(): ?string
    {
        return $this->statusBy;
    }

    public function editedAt(): ?\DateTimeImmutable
    {
        return $this->editedAt;
    }

    /** The caller persists and audits under the same lock; a stale state changes no field. */
    public function transition(CommentStatus $expected, CommentStatus $target, \DateTimeImmutable $now, ?string $actor): void
    {
        if ($expected !== $this->status) {
            throw new \DomainException('state_conflict');
        }
        $allowed = match ($this->status) {
            CommentStatus::Pending  => [CommentStatus::Approved, CommentStatus::Spam, CommentStatus::Trash],
            CommentStatus::Approved => [CommentStatus::Pending, CommentStatus::Spam, CommentStatus::Trash],
            CommentStatus::Spam     => [CommentStatus::Pending, CommentStatus::Trash],
            CommentStatus::Trash    => [$this->restorationStatus()],
        };

        if (!\in_array($target, $allowed, true)) {
            throw new \DomainException('invalid_transition');
        }
        $this->priorStatus = CommentStatus::Trash === $target ? $this->status : null;
        $this->status = $target;
        $this->statusAt = $now;
        $this->statusBy = $actor;
    }

    private function restorationStatus(): CommentStatus
    {
        return CommentStatus::Spam === $this->priorStatus ? CommentStatus::Spam : CommentStatus::Pending;
    }
}
