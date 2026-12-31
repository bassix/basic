<?php

declare(strict_types=1);

namespace App\Core\Contact\Application;

use App\Core\Contact\Domain\ContactActivity;
use App\Core\Contact\Domain\ContactRequest;
use App\Core\Contact\Domain\ContactRequestStatus;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\CustomerFilter;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\Transaction;
use Psr\Log\LoggerInterface;
use Symfony\Component\Uid\Uuid;

/** Contact inbox and team responsibility; reading never mutates a request. */
final readonly class ContactInbox
{
    public const int DEFAULT_LIMIT = 20;
    public const int MAX_LIMIT = 50;

    public function __construct(
        private ContactRequests $requests,
        private ContactStaffDirectory $staff,
        private ContactActivities $activities,
        private Transaction $transaction,
        private Clock $clock,
        private ContactAttachments $attachments,
        private ContactAssignmentNotice $notice,
        private LoggerInterface $securityLogger,
        private ContactReplies $replies,
    ) {
    }

    /** @throws ContactStatusRefused */
    public function list(?string $status, int $page, int $limit, string $sort = 'received', string $direction = 'desc', ?string $search = null, ?\DateTimeImmutable $from = null, ?\DateTimeImmutable $to = null, string $assignment = 'team', ?string $actorId = null, ?CustomerFilter $customer = null): ContactRequestList
    {
        $filter = \in_array($status, ['open', 'activity'], true) ? $status : (null === $status ? null : $this->status($status));
        $page = max(1, $page);
        $limit = min(self::MAX_LIMIT, max(1, $limit));
        $search = null === $search || '' === trim($search) ? null : trim($search);
        $counts = $this->requests->countByStatus($search, $from, $to, $assignment, $actorId, $customer);
        $counts['open'] = $counts['new'] + $counts['read'];
        $total = $this->requests->matchingCount($filter, $search, $from, $to, $assignment, $actorId, $customer);
        $items = array_map($this->view(...), $this->requests->page($filter, ($page - 1) * $limit, $limit, $sort, $direction, $search, $from, $to, $assignment, $actorId, $customer));

        return new ContactRequestList($items, $total, $page, max(1, (int) ceil($total / $limit)), $counts);
    }

    /** @throws UnknownContactRequest */
    public function read(string $id): ContactRequestView
    {
        return $this->detail($this->requests->get($id) ?? throw new UnknownContactRequest());
    }

    /** @throws UnknownContactRequest|ContactStatusRefused */
    public function changeStatus(string $id, string $status, string $actorId, ?string $seenAt = null, ?string $openedFrom = null): ContactRequestView
    {
        $target = $this->status($status);

        return $this->transaction->runWriting(function () use ($id, $target, $actorId, $seenAt, $openedFrom): ContactRequestView {
            $request = $this->mutable($id);
            $previous = $request->status();

            // Opening a detail must not undo another employee's work or acknowledge replies on a stale view.
            if (null !== $openedFrom && $previous->isInbox() && $previous->value !== $openedFrom) {
                return $this->detail($request);
            }

            if (!$request->changeStatus($target)) {
                throw new ContactStatusRefused(ContactStatusRefused::TRANSITION);
            }

            $acknowledge = null !== $seenAt && $seenAt === $request->replyUpdatedAt && ContactRequestStatus::New !== $target && ($request->unreadReply || $request->replyWarning);

            if ($acknowledge) {
                $request->unreadReply = $request->replyWarning = false;
            }

            if ($previous !== $target || $acknowledge) {
                $this->requests->save($request);
            }

            if ($previous !== $target) {
                $this->activities->add(ContactActivity::status(Uuid::v7()->toRfc4122(), $id, $target, $actorId, $this->clock->now()));
            }

            return $this->detail($request);
        });
    }

    /** @throws UnknownContactRequest|ContactStatusRefused */
    public function markSpam(string $id, string $actorId): ContactRequestView
    {
        return $this->transaction->runWriting(function () use ($id, $actorId): ContactRequestView {
            $request = $this->mutable($id);

            if (!$request->markSpam()) {
                throw new ContactStatusRefused(ContactStatusRefused::TRANSITION);
            }
            $this->requests->save($request);
            $this->activities->add(ContactActivity::status(Uuid::v7()->toRfc4122(), $id, ContactRequestStatus::Spam, $actorId, $this->clock->now()));

            return $this->detail($request);
        });
    }

    /**
     * The requested assignee must still be active and contact capable; null removes responsibility. A new assignee other
     * than the actor gets one notification mail; unassigning, assigning to oneself or repeating the assignment sends none.
     */
    public function assign(string $id, ?string $assigneeId, ?string $actorId = null): ContactRequestView
    {
        if (null !== $assigneeId && (!Uuid::isValid($assigneeId) || !$this->staff->findEligible($assigneeId) instanceof ContactStaff)) {
            throw new Rejected(Rejection::Validation, violations: [['field' => 'assigneeId', 'code' => 'invalid']]);
        }

        // One transaction holds the assignment and the MailIntent (R-95-51): a failing queue write rolls both back.
        return $this->notice->within(function () use ($id, $assigneeId, $actorId): ContactRequestView {
            $request = $this->mutable($id);

            // Re-checked under the account lock: a deactivation or lost contact right committed meanwhile is seen here.
            if (null !== $assigneeId && !$this->staff->findEligible($assigneeId) instanceof ContactStaff) {
                throw new Rejected(Rejection::Validation, violations: [['field' => 'assigneeId', 'code' => 'invalid']]);
            }
            $changed = $request->assigneeId !== $assigneeId;
            $request->assign($assigneeId);
            $this->requests->save($request);

            $activityId = Uuid::v7()->toRfc4122();

            if ($changed) {
                $this->activities->add(ContactActivity::assignment($activityId, $id, $assigneeId, $actorId, $this->clock->now()));
            }

            if ($changed && null !== $assigneeId && $assigneeId !== $actorId) {
                $this->notice->queue($assigneeId, $activityId, $id, $request->name, $request->subject);
            }

            return $this->detail($request);
        }, $assigneeId);
    }

    /** @throws UnknownContactRequest */
    public function delete(string $id, string $actorId): void
    {
        $this->requests->purgeTrashed($id);
        $this->securityLogger->info('contact.purged', ['event' => 'contact.purged', 'actor' => $actorId, 'contact' => $id]);
    }

    public function trash(string $id, string $actorId): ContactRequestView
    {
        return $this->lifecycle($id, $actorId, false);
    }

    public function restore(string $id, string $actorId): ContactRequestView
    {
        return $this->lifecycle($id, $actorId, true);
    }

    private function lifecycle(string $id, string $actorId, bool $restore): ContactRequestView
    {
        return $this->transaction->runWriting(function () use ($id, $actorId, $restore): ContactRequestView {
            $request = $this->requests->getForMutation($id) ?? throw new UnknownContactRequest();

            if (!($restore ? $request->restore($this->clock->now()) : $request->trash())) {
                throw new Rejected(Rejection::StateConflict);
            }

            if (!$restore) {
                $this->replies->cancelQueuedForContact($id);
            }
            $kind = $restore ? 'restore' : 'trash';
            $this->requests->save($request);
            $this->activities->add(ContactActivity::lifecycle(Uuid::v7()->toRfc4122(), $id, $kind, $request->status(), $actorId, $this->clock->now()));

            return $this->detail($request);
        });
    }

    private function mutable(string $id): ContactRequest
    {
        $request = $this->requests->getForMutation($id) ?? throw new UnknownContactRequest();

        if (ContactRequestStatus::Trash === $request->status()) {
            throw new Rejected(Rejection::StateConflict);
        }

        return $request;
    }

    /** What every answer about one request holds: the page replaces what it shows with it, so nothing may be missing (#3012). */
    private function detail(ContactRequest $request): ContactRequestView
    {
        return $this->view($request)->withAttachments($this->attachments->forContact($request->id));
    }

    private function view(ContactRequest $request): ContactRequestView
    {
        return ContactRequestView::of($request, null === $request->assigneeId ? null : $this->assignee($request->assigneeId));
    }

    /** A stored assignee who is no longer eligible, or no longer exists, stays visible (unknown label) and can be replaced. */
    private function assignee(string $id): ContactStaff
    {
        return $this->staff->findEligible($id) ?? $this->staff->author($id) ?? new ContactStaff($id, null);
    }

    private function status(string $status): ContactRequestStatus
    {
        return ContactRequestStatus::tryFrom($status) ?? throw new ContactStatusRefused(ContactStatusRefused::INVALID);
    }
}
