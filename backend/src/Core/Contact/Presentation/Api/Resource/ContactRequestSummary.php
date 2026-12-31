<?php

declare(strict_types=1);

namespace App\Core\Contact\Presentation\Api\Resource;

use App\Core\Contact\Application\ContactRequestView;

/** One row of the inbox (R-32-24): what the list shows, without `extra` and without the hashes of the anti-spam chain. */
final readonly class ContactRequestSummary
{
    public const array STATUS = ['type' => 'string', 'enum' => ['new', 'read', 'done', 'spam', 'trash']];

    /** The OpenAPI schema of a row, inlined into the page (the row is not a resource of its own). */
    public const array SCHEMA = [
        'type'       => 'object',
        'required'   => ['id', 'name', 'email', 'subject', 'message', 'status', 'createdAt'],
        'properties' => [
            'id'                => ['type' => 'string'],
            'name'              => ['type' => 'string'],
            'email'             => ['type' => 'string'],
            'subject'           => ['type' => ['string', 'null']],
            'message'           => ['type' => 'string'],
            'status'            => self::STATUS,
            'unreadReply'       => ['type' => 'boolean'],
            'replyUpdatedAt'    => ['type' => ['string', 'null'], 'format' => 'date-time'],
            'replyWarning'      => ['type' => 'boolean'],
            'restorationStatus' => ['type' => ['string', 'null'], 'enum' => ['new', 'read', 'done', 'spam', null]],
            'createdAt'         => ['type' => 'string', 'format' => 'date-time'],
            'lastReply'         => ['type' => ['object', 'null'], 'properties' => ['direction' => ['type' => 'string', 'enum' => ['incoming', 'outgoing']], 'status' => ['type' => 'string'], 'restorationStatus' => ['type' => ['string', 'null'], 'enum' => ['new', 'read', 'done', 'spam', null]],
                'createdAt'                                                                    => ['type' => 'string', 'format' => 'date-time']]],
            'assignee' => ['type' => ['object', 'null'], 'properties' => ['id' => ['type' => 'string'], 'label' => ['type' => ['string', 'null']]]],
        ],
    ];

    public function __construct(
        public string $id,
        public string $name,
        public string $email,
        public ?string $subject,
        public string $message,
        public string $status,
        public string $createdAt,
        public ?\App\Core\Contact\Application\ContactStaff $assignee,
        public ?ContactReplySummary $lastReply = null,
        public ?string $restorationStatus = null,
        public bool $unreadReply = false,
        public bool $replyWarning = false,
        public ?string $replyUpdatedAt = null,
    ) {
    }

    public static function of(ContactRequestView $request, ?ContactReplySummary $lastReply = null): self
    {
        return new self($request->id, $request->name, $request->email, $request->subject, $request->message, $request->status, $request->createdAt->format(\DATE_ATOM), $request->assignee, $lastReply, $request->restorationStatus, $request->unreadReply, $request->replyWarning, $request->replyUpdatedAt);
    }
}
