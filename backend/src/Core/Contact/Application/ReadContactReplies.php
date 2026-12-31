<?php

declare(strict_types=1);

namespace App\Core\Contact\Application;

use App\Core\Mail\Application\MailHistory;

final readonly class ReadContactReplies
{
    public function __construct(private ContactRequests $requests, private ContactReplies $replies, private MailHistory $history, private ContactStaffDirectory $staff)
    {
    }

    /** @return array{items:list<ContactReplyView>,total:int,page:int,pages:int} */
    public function page(string $contactId, int $page, int $limit): array
    {
        $this->requests->get($contactId) ?? throw new UnknownContactRequest();
        $page = max(1, $page);
        $limit = min(50, max(1, $limit));
        $total = $this->replies->count($contactId);

        return ['items' => array_map($this->view(...), $this->replies->page($contactId, ($page - 1) * $limit, $limit)), 'total' => $total, 'page' => $page, 'pages' => max(1, (int) ceil($total / $limit))];
    }
    public function view(\App\Core\Contact\Domain\ContactReply $reply): ContactReplyView
    {
        return ContactReplyView::of($reply, $this->history, null === $reply->authorId ? null : $this->staff->author($reply->authorId));
    }
}
