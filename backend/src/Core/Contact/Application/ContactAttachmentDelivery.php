<?php

declare(strict_types=1);

namespace App\Core\Contact\Application;

/** Resolves the stored bytes of one attachment of one contact request, for the authorised download only. */
final readonly class ContactAttachmentDelivery
{
    public function __construct(private ContactAttachments $attachments, private ContactAttachmentFiles $files, private ContactRequests $requests)
    {
    }

    /** @throws UnknownContactRequest when the attachment is missing, belongs to another request, or its file is gone */
    public function file(string $contactId, string $attachmentId): AttachmentFile
    {
        $request = $this->requests->get($contactId);

        if (!$request instanceof \App\Core\Contact\Domain\ContactRequest || \App\Core\Contact\Domain\ContactRequestStatus::Trash === $request->status()) {
            throw new UnknownContactRequest();
        }
        $attachment = $this->attachments->find($contactId, $attachmentId) ?? throw new UnknownContactRequest();
        $path = $this->files->path($attachment->id) ?? throw new UnknownContactRequest();

        return new AttachmentFile($path, $attachment->name, $attachment->mime);
    }
}
