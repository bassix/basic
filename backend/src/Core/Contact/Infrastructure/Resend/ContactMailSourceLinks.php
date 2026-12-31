<?php

declare(strict_types=1);

namespace App\Core\Contact\Infrastructure\Resend;

use App\Core\Contact\Application\ContactReplies;
use App\Core\Contact\Application\ContactRequests;
use App\Core\Contact\Domain\ContactRequest;
use App\Core\Mail\Application\MailSourceLinks;

/** A reply mail's source is the reply record; its link target is the parent enquiry, if both still exist. */
final readonly class ContactMailSourceLinks implements MailSourceLinks
{
    public function __construct(private ContactRequests $requests, private ContactReplies $replies)
    {
    }

    public function recipientName(string $occasion, string $recordId, string $address): ?string
    {
        if (!\in_array($occasion, ['contact-reply', 'contact-confirmation'], true)) {
            return null;
        }
        $id = 'contact-reply' === $occasion ? $this->replies->get($recordId)?->contactId : $recordId;
        $request = null !== $id ? $this->requests->get($id) : null;

        return $request instanceof ContactRequest && \App\Core\Contact\Domain\ContactRequestStatus::Trash !== $request->status() && 0 === strcasecmp($request->email, $address) && '' !== trim($request->name) ? $request->name : null;
    }

    public function contactRequestIds(array $sources): array
    {
        $replyIds = [];
        $candidates = [];

        foreach ($sources as $source) {
            if ('contact-reply' === $source['occasion']) {
                $replyIds[] = $source['recordId'];
            } else {
                $candidates[$source['recordId']] = $source['recordId'];
            }
        }
        $parents = $this->replies->contactIds($replyIds);
        $existing = array_flip($this->requests->existingIds(array_values(array_unique([...array_values($candidates), ...array_values($parents)]))));
        $links = [];

        foreach ($candidates as $recordId) {
            if (isset($existing[$recordId])) {
                $links[$recordId] = $recordId;
            }
        }

        foreach ($parents as $replyId => $requestId) {
            if (isset($existing[$requestId])) {
                $links[$replyId] = $requestId;
            }
        }

        return $links;
    }
}
