<?php

declare(strict_types=1);

namespace App\Core\Comment\Infrastructure\Persistence;

use App\Core\Comment\Application\CommentAudit;
use App\Core\Comment\Application\CommentInput;
use App\Core\Comment\Application\Comments;
use App\Core\Comment\Domain\AuthorKind;
use App\Core\Comment\Domain\Comment;
use App\Core\Comment\Domain\CommentStatus;
use App\Core\Comment\Infrastructure\CommentNotices;
use App\Core\Content\Application\CommentPost;
use App\Core\Content\Application\CommentPosts;
use App\Core\Shared\Application\AccountNames;
use App\Core\Shared\Application\AntiSpam\Submission;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Domain\AccountName;
use App\Core\Shared\Module\ModuleRegistry;
use App\Core\Site\Application\SiteBrandReader;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Types\Types;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\Security\Core\Authentication\Token\Storage\TokenStorageInterface;
use Symfony\Component\Security\Core\Authorization\AuthorizationCheckerInterface;
use Symfony\Component\Uid\Uuid;

/** Admission, retention and moderation share one fence; every selected item commits independently. */
final readonly class AdminCommentActions
{
    public function __construct(
        private Comments $comments,
        private CommentPosts $posts,
        private CommentAudit $audit,
        private Clock $clock,
        private CommentWrite $writes,
        private EntityManagerInterface $em,
        private Connection $db,
        private AuthorizationCheckerInterface $authorization,
        private TokenStorageInterface $tokens,
        private ModuleGate $modules,
        private AccountNames $names,
        private SiteBrandReader $brand,
        private CommentNotices $notices,
    ) {
    }

    /** @param array<string, mixed> $body
     * @return list<array{id: string, changed: bool, reason: ?string}>
     */
    public function bulk(array $body): array
    {
        if ([] !== array_diff(array_keys($body), ['action', 'items'])) {
            throw new Rejected(Rejection::Validation);
        }
        $action = $body['action'] ?? null;
        $items = $body['items'] ?? null;
        $actions = ['approve', 'unapprove', 'spam', 'not_spam', 'trash', 'restore', 'delete'];

        if (!\is_string($action) || !\in_array($action, $actions, true)
            || !\is_array($items) || !array_is_list($items) || [] === $items || \count($items) > 100) {
            throw new Rejected(Rejection::Validation);
        }
        $selected = [];

        foreach ($items as $item) {
            if (\is_array($item) && [] !== array_diff(array_keys($item), ['id', 'status'])) {
                throw new Rejected(Rejection::Validation);
            }
            $id = \is_array($item) ? ($item['id'] ?? null) : null;
            $status = \is_array($item) ? ($item['status'] ?? null) : null;
            $valid = \is_string($id) && Uuid::isValid($id) && !isset($selected[$id])
                && \is_string($status) && CommentStatus::tryFrom($status) instanceof CommentStatus;

            if (!$valid) {
                throw new Rejected(Rejection::Validation);
            }
            $selected[$id] = CommentStatus::from($status);
        }
        $results = [];

        foreach ($selected as $id => $expected) {
            $reason = $this->writes->run(fn (): ?string => $this->change($id, $expected, $action));
            $results[] = ['id' => $id, 'changed' => null === $reason, 'reason' => $reason];
        }

        return $results;
    }

    /** @param array<string, mixed> $body */
    public function reply(string $id, array $body): string
    {
        $this->permit('comments.moderate');

        if ([] !== array_diff(array_keys($body), ['message', 'as', 'approve', 'status'])) {
            throw new Rejected(Rejection::Validation);
        }
        $message = $body['message'] ?? null;
        $as = $body['as'] ?? 'site';
        $approve = $body['approve'] ?? false;

        if (!\is_string($message) || !\in_array($as, ['site', 'own'], true) || !\is_bool($approve)) {
            throw new Rejected(Rejection::Validation);
        }
        $input = new CommentInput(Submission::fromPayload('comment', '', ['message' => $message]));
        $text = $input->message;
        $length = mb_strlen($text);

        if ($length < CommentInput::MESSAGE_MIN || $length > CommentInput::MESSAGE_MAX) {
            throw new Rejected(Rejection::Validation, violations: [['field' => 'message', 'code' => 'invalid']]);
        }
        $actor = (string) $this->tokens->getToken()?->getUserIdentifier();
        $name = 'own' === $as ? $this->names->name($actor) : ($this->brand)()?->siteName;

        if (null === $name || '' === trim($name)) {
            $code = 'own' === $as ? 'display_name_required' : 'required';

            throw new Rejected(Rejection::Validation, violations: [['field' => 'as', 'code' => $code]]);
        }
        $replyId = Uuid::v7()->toRfc4122();
        $this->writes->run(function () use ($id, $body, $text, $approve, $actor, $name, $replyId): void {
            $this->permit('comments.moderate');
            $comment = $this->comments->find($id);

            if (!$comment instanceof Comment) {
                throw new Rejected(Rejection::StateConflict);
            }
            $root = null === $comment->parentId ? $comment : $this->comments->find($comment->parentId);
            $expected = $body['status'] ?? null;
            $stale = !\is_string($expected) || $comment->status()->value !== $expected;
            $parentHidden = !$root instanceof Comment || CommentStatus::Approved !== $root->status();
            $replyable = \in_array($comment->status(), [CommentStatus::Pending, CommentStatus::Approved], true);
            $needsApproval = CommentStatus::Pending === $comment->status() && !$approve;

            if ($stale || !$replyable || $needsApproval
                || ($parentHidden && (!$approve || !$root instanceof Comment || $root->id !== $comment->id))) {
                throw new Rejected(Rejection::StateConflict);
            }

            if (!$this->posts->find($comment->postId, $comment->locale) instanceof CommentPost) {
                throw new Rejected(Rejection::PostGone);
            }

            if (!\in_array($root->status(), [CommentStatus::Pending, CommentStatus::Approved], true)) {
                throw new Rejected(Rejection::StateConflict);
            }

            if (CommentStatus::Pending === $comment->status()) {
                $comment->transition(CommentStatus::Pending, CommentStatus::Approved, $this->clock->now(), $actor);
                $this->audit->record($comment, CommentStatus::Pending);
            }
            $reply = new Comment(
                $replyId,
                $comment->postId,
                $comment->postTitle,
                $comment->locale,
                $root->id,
                AuthorKind::Team,
                null,
                mb_substr($name, 0, AccountName::MAX_LENGTH),
                null,
                $text,
                hash('sha256', $text),
                CommentStatus::Approved,
                $this->clock->now(),
                $actor,
            );
            $this->comments->add($reply);
            $this->audit->record($reply, null);
        });

        return $replyId;
    }

    private function change(string $id, CommentStatus $expected, string $action): ?string
    {
        $delete = 'delete' === $action;
        $allowed = $this->authorization->isGranted($delete ? 'comments.delete' : 'comments.moderate');
        $active = $this->modules->isActive(ModuleRegistry::COMMENTS);

        if (!$allowed || (!$delete && !$active)) {
            return 'forbidden';
        }

        if ($delete && !$this->authorization->isGranted('IS_AUTHENTICATED_FULLY')) {
            return 'forbidden';
        }
        $comment = $this->comments->find($id);

        if (!$comment instanceof Comment) {
            return 'unknown';
        }

        if ($comment->status() !== $expected) {
            return 'state_conflict';
        }
        $actionAllowed = match ($action) {
            'approve'           => CommentStatus::Pending === $expected,
            'unapprove'         => CommentStatus::Approved === $expected,
            'not_spam'          => CommentStatus::Spam === $expected,
            'restore', 'delete' => CommentStatus::Trash === $expected,
            'spam'              => \in_array($expected, [CommentStatus::Pending, CommentStatus::Approved], true),
            'trash'             => CommentStatus::Trash !== $expected,
            default             => false,
        };

        if (!$actionAllowed) {
            return 'state_conflict';
        }
        $actor = $this->tokens->getToken()?->getUserIdentifier();

        if ($delete) {
            if (CommentStatus::Trash !== $expected) {
                return 'state_conflict';
            }
            $this->db->executeStatement(
                'UPDATE post_comment SET parent_id = ? WHERE parent_id = ?',
                [null, $id],
                [Types::STRING, Types::STRING],
            );
            $this->notices->forget([$id]);
            $this->em->remove($comment);
            $this->audit->deleted($comment, $actor);

            return null;
        }

        if (\in_array($action, ['approve', 'unapprove'], true)
            && !$this->posts->find($comment->postId, $comment->locale) instanceof CommentPost) {
            return 'post_gone';
        }
        $target = match ($action) {
            'approve' => CommentStatus::Approved,
            'spam'    => CommentStatus::Spam,
            'trash'   => CommentStatus::Trash,
            'restore' => CommentStatus::Spam === $comment->priorStatus() ? CommentStatus::Spam : CommentStatus::Pending,
            default   => CommentStatus::Pending,
        };

        try {
            $comment->transition($expected, $target, $this->clock->now(), $actor);
        } catch (\DomainException) {
            return 'state_conflict';
        }
        $this->audit->record($comment, $expected);

        return null;
    }

    private function permit(string $permission): void
    {
        if (!$this->authorization->isGranted($permission) || !$this->modules->isActive(ModuleRegistry::COMMENTS)) {
            throw new \Symfony\Component\Security\Core\Exception\AccessDeniedException();
        }
    }
}
