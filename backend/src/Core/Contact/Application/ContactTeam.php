<?php

declare(strict_types=1);

namespace App\Core\Contact\Application;

use App\Core\Contact\Domain\ContactActivity;
use App\Core\Contact\Domain\ContactReply;
use App\Core\Contact\Domain\ContactRequestStatus;
use App\Core\Mail\Application\MailHistory;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\Transaction;
use Symfony\Component\Uid\Uuid;

/** Private staff history, independent of outgoing mail and its templates. */
final readonly class ContactTeam
{
    public const int MAX_NOTE = 5000;

    public function __construct(
        private ContactRequests $requests,
        private ContactActivities $activities,
        private ContactStaffDirectory $staff,
        private Clock $clock,
        private Transaction $transaction,
        private MailHistory $history,
    ) {
    }

    /** @return array{items:list<ContactActivityView>,total:int,page:int,pages:int} */
    public function page(string $contactId, int $page, int $limit): array
    {
        $this->requests->get($contactId) ?? throw new UnknownContactRequest();
        $page = max(1, $page);
        $limit = min(50, max(1, $limit));
        $total = $this->activities->count($contactId);

        return [
            'items' => array_map($this->view(...), $this->activities->page($contactId, ($page - 1) * $limit, $limit)),
            'total' => $total,
            'page'  => $page,
            'pages' => max(1, (int) ceil($total / $limit)),
        ];
    }

    /** @return array{items:list<array<string,mixed>>,total:int,page:int,pages:int} */
    public function conversation(string $contactId, int $page, int $limit, bool $withReplies, ?ConversationEntry $before = null): array
    {
        $contact = $this->requests->get($contactId) ?? throw new UnknownContactRequest();
        $limit = min(50, max(1, $limit));
        $latestIncomingId = $withReplies && $contact->unreadReply ? $this->activities->latestIncomingId($contactId) : null;
        $result = $this->activities->conversation($contactId, $page, $limit, $withReplies, $before)
            ?? throw new Rejected(Rejection::Validation, violations: [['field' => 'before', 'code' => 'invalid']]);
        $ids = [];

        foreach ($result['items'] as $entry) {
            $ids[] = $entry->authorId;

            if ($entry instanceof ContactActivity && 'assignment' === $entry->kind) {
                $ids[] = $entry->message;
            }
        }
        $staff = $this->staff->authors(array_values(array_unique(array_filter($ids, static fn (?string $id): bool => null !== $id))));
        $states = $this->history->deliveriesOf(SendContactReply::OCCASION, array_column($result['items'], 'id'));
        $reasons = $this->history->deliveryReasonsOf(SendContactReply::OCCASION, array_column($result['items'], 'id'));
        $items = array_map(static function (ContactActivity|ContactReply $entry) use ($staff, $states, $reasons, $contact, $latestIncomingId): array {
            $author = $staff[$entry->authorId ?? ''] ?? null;
            $common = ['id' => $entry->id, 'message' => $entry->message, 'author' => $author, 'createdAt' => $entry->createdAt->format(\DATE_ATOM)];

            if ($entry instanceof ContactActivity) {
                $common['message'] = 'note' === $entry->kind ? $entry->message : null;

                return $common + ['kind' => $entry->kind, 'status' => $entry->status, 'assigned' => $entry->assigned, 'assignee' => 'assignment' === $entry->kind ? ($staff[$entry->message ?? ''] ?? null) : null];
            }

            if ('incoming' === $entry->direction && $entry->id === $latestIncomingId) {
                $common['replyUpdatedAt'] = $contact->replyUpdatedAt;
            }

            // Historical replies predate separate answer metadata and used this exact server suffix.
            $suffix = "\n\n" . ContactReplyMail::quoted($contact->message);
            $quoted = null !== $entry->answer ? $entry->quoted : ('outgoing' === $entry->direction && str_ends_with($entry->message, $suffix));
            $answer = $entry->answer ?? ($quoted ? substr($entry->message, 0, -strlen($suffix)) : $entry->message);

            return $common + ['cancellationReason' => 'contact_trashed' === ($reasons[$entry->id] ?? null) ? 'contact_trashed' : null, 'answer' => $answer, 'quoted' => $quoted, 'kind' => 'incoming' === $entry->direction ? 'customerReply' : 'reply', 'subject' => $entry->subject, 'status' => 'incoming' === $entry->direction ? 'received' : ($states[$entry->id] ?? 'unknown'), 'direction' => $entry->direction, 'reportedFrom' => $entry->reportedFrom, 'attachmentPresent' => $entry->attachmentPresent, 'attachmentSummary' => [] === ($entry->attachments ?? []) ? null : implode("\n", array_column($entry->attachments ?? [], 'name')), 'attachments' => $entry->attachments ?? [], 'attachmentCount' => $entry->attachmentCount, 'automatic' => $entry->automatic, 'textState' => $entry->textState];
        }, $result['items']);

        return ['items' => $items, 'total' => $result['total'], 'page' => $page, 'pages' => max(1, (int) ceil($result['total'] / $limit))];
    }

    public function note(string $contactId, string $id, string $message, string $actorId): ContactActivityView
    {
        if (36 !== strlen($id) || !Uuid::isValid($id) || strtolower($id) !== $id || !mb_check_encoding($message, 'UTF-8') || '' === trim($message) || mb_strlen($message) > self::MAX_NOTE || 1 === preg_match('/[\x00-\x08\x0b\x0c\x0e-\x1f]/', $message)) {
            throw new Rejected(Rejection::Validation, violations: [['field' => 'message', 'code' => 'invalid']]);
        }

        return $this->transaction->runWriting(function () use ($contactId, $id, $message, $actorId): ContactActivityView {
            $contact = $this->requests->getForMutation($contactId) ?? throw new UnknownContactRequest();

            if (ContactRequestStatus::Trash === $contact->status()) {
                throw new Rejected(Rejection::StateConflict);
            }
            $existing = $this->activities->get($id);

            if ($existing instanceof ContactActivity) {
                if ('note' !== $existing->kind || $existing->contactId !== $contactId || $existing->message !== $message || $existing->authorId !== $actorId) {
                    throw new Rejected(Rejection::VersionConflict);
                }

                return $this->view($existing);
            }
            $activity = ContactActivity::note($id, $contactId, $message, $actorId, $this->clock->now());
            $this->activities->add($activity);

            return $this->view($activity);
        });
    }

    private function view(ContactActivity $activity): ContactActivityView
    {
        return new ContactActivityView(
            $activity->id,
            $activity->kind,
            $activity->message,
            $activity->status,
            null === $activity->authorId ? null : $this->staff->author($activity->authorId),
            $activity->createdAt->format(\DATE_ATOM),
        );
    }
}
