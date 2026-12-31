<?php

declare(strict_types=1);

namespace App\Core\Contact\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Delete;
use ApiPlatform\Metadata\Get;
use ApiPlatform\Metadata\Patch;
use ApiPlatform\Metadata\Post;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\RequestBody;
use ApiPlatform\OpenApi\Model\Response;
use App\Core\Contact\Application\ContactAttachmentView;
use App\Core\Contact\Application\ContactRequestView;
use App\Core\Contact\Presentation\Api\ContactInboxProcessor;
use App\Core\Contact\Presentation\Api\ContactInboxProvider;

/**
 * One contact request with every field (R-32-24). Reading changes nothing: the admin marks a request `read` with an
 * explicit PATCH. An unknown or malformed ID is a 404 without anything about the request (R-32-37).
 */
#[ApiResource(shortName: 'ContactRequestDetail', operations: [
    new Get(
        uriTemplate: '/admin/contact-requests/{id}',
        defaults: ['_action' => 'contact.read'],
        stateless: false,
        openapi: new Operation(summary: 'Reads a contact request; the status stays as it is.'),
        provider: ContactInboxProvider::class,
    ),
    new Patch(
        uriTemplate: '/admin/contact-requests/{id}/assignment',
        defaults: ['_action' => 'contact.status', '_fresh_password' => false],
        stateless: false,
        openapi: new Operation(summary: 'Assigns an active contact-capable staff member, or clears assignment.'),
        read: false,
        deserialize: false,
        validate: false,
        processor: ContactInboxProcessor::class,
    ),
    new Patch(
        uriTemplate: '/admin/contact-requests/{id}',
        defaults: ['_action' => 'contact.status', '_fresh_password' => false],
        stateless: false,
        openapi: new Operation(
            responses: [
                '422' => new Response('The body has invalid fields (`invalid_request`), the status is unknown (`validation`, violation `invalid`) or the request is or would become `spam` (`validation`, violation `transition`; a spam request leaves the quarantine only through the release).', new \ArrayObject(self::PROBLEM)),
            ],
            summary: 'Changes the status of a contact request within new, read and done.',
            requestBody: new RequestBody('Status and optional acknowledgement time.', new \ArrayObject([
                'application/merge-patch+json' => ['schema' => ['type' => 'object', 'required' => ['status'], 'additionalProperties' => false, 'properties' => ['openedFrom' => ['type' => 'string', 'enum' => ['new', 'read', 'done'], 'description' => 'On opening, send the observed status. Target read for new or read, done for done. A changed inbox status leaves the request untouched.'], 'seenAt' => ['type' => 'string', 'format' => 'date-time', 'description' => 'Echo replyUpdatedAt to acknowledge only the displayed replies.'], 'status' => ['type' => 'string', 'enum' => ['new', 'read', 'done']]]]],
            ]), true),
        ),
        read: false,
        deserialize: false,
        validate: false,
        processor: ContactInboxProcessor::class,
    ),
    new Post(
        uriTemplate: '/admin/contact-requests/{id}/spam',
        defaults: ['_action' => 'contact.status', '_fresh_password' => false],
        stateless: false,
        status: 200,
        openapi: new Operation(summary: 'Moves a contact request into spam quarantine without sending mail.'),
        read: false,
        deserialize: false,
        validate: false,
        processor: ContactInboxProcessor::class,
    ),
    new Post(
        uriTemplate: '/admin/contact-requests/{id}/trash',
        defaults: ['_action' => 'contact.delete', '_fresh_password' => false],
        stateless: false,
        status: 200,
        openapi: new Operation(responses: ['404' => new Response('Unknown contact request (not_found).', new \ArrayObject(self::PROBLEM)), '409' => new Response('Invalid current state (state_conflict); nothing changed.', new \ArrayObject(self::PROBLEM))], summary: 'Moves a contact request to Trash without sending mail.'),
        read: false,
        deserialize: false,
        validate: false,
        processor: ContactInboxProcessor::class,
    ),
    new Post(
        uriTemplate: '/admin/contact-requests/{id}/restore',
        defaults: ['_action' => 'contact.delete', '_fresh_password' => false],
        stateless: false,
        status: 200,
        openapi: new Operation(responses: ['404' => new Response('Unknown contact request (not_found).', new \ArrayObject(self::PROBLEM)), '409' => new Response('Invalid current state (state_conflict); nothing changed.', new \ArrayObject(self::PROBLEM))], summary: 'Restores a trashed request to its prior state without sending mail.'),
        read: false,
        deserialize: false,
        validate: false,
        processor: ContactInboxProcessor::class,
    ),
    new Delete(
        uriTemplate: '/admin/contact-requests/{id}',
        defaults: ['_action' => 'contact.delete', '_fresh_password' => true],
        stateless: false,
        openapi: new Operation(responses: ['404' => new Response('Unknown contact request (not_found).', new \ArrayObject(self::PROBLEM)), '409' => new Response('Invalid current state (state_conflict); nothing changed.', new \ArrayObject(self::PROBLEM))], summary: 'Permanently deletes a contact request only from Trash.'),
        read: false,
        processor: ContactInboxProcessor::class,
    ),
    new Post(
        uriTemplate: '/admin/contact-requests/{id}/release',
        defaults: ['_action' => 'contact.release', '_fresh_password' => false],
        stateless: false,
        status: 200,
        openapi: new Operation(
            responses: [
                '200' => new Response('The released request, now `new`.', new \ArrayObject(['application/json' => ['schema' => ['$ref' => '#/components/schemas/ContactRequestDetail']]])),
                '409' => new Response('The request is not (or no longer) `spam`; nothing is planned again.', new \ArrayObject(self::PROBLEM)),
                '429' => new Response('The mail queue cannot hold the planned mails (`rate_limited`, `Retry-After`); the request stays `spam`.', new \ArrayObject(self::PROBLEM)),
            ],
            summary: 'Releases a spam request: it becomes `new` and its mails are planned exactly once.',
            requestBody: new RequestBody('An empty JSON object; the body is not read.', new \ArrayObject(['application/json' => ['schema' => ['type' => 'object']]])),
        ),
        read: false,
        deserialize: false,
        validate: false,
        processor: ContactInboxProcessor::class,
    ),
])]
final readonly class ContactRequestDetail
{
    public const array PROBLEM = ['application/problem+json' => ['schema' => ['$ref' => '#/components/schemas/Error']]];

    /** Editable greeting in the stored request language. */
    public string $greeting;

    /** Stored request locale code, including a language since disabled for new requests. */
    public string $mailLanguage;

    /** @param array<string,mixed> $extra */
    public function __construct(
        #[ApiProperty(required: true)]
        public string $id,
        #[ApiProperty(required: true)]
        public string $name,
        #[ApiProperty(required: true)]
        public string $email,
        #[ApiProperty(required: true)]
        public ?string $subject,
        #[ApiProperty(required: true)]
        public string $message,
        #[ApiProperty(required: true, openapiContext: ['enum' => ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it']])]
        public string $locale,
        #[ApiProperty(required: true, openapiContext: ContactRequestSummary::STATUS)]
        public string $status,
        #[ApiProperty(required: true, openapiContext: ['type' => 'object', 'description' => 'Fields of the registered form extensions.'])]
        public array $extra,
        #[ApiProperty(required: true, openapiContext: ['format' => 'date-time', 'description' => 'When the website accepted the request (ISO 8601).'])]
        public string $createdAt,
        public ?\App\Core\Contact\Application\ContactStaff $assignee,
        /** @var list<array{id: string, name: string, mime: string, bytes: int, url: string}> $attachments */
        #[ApiProperty(required: true, openapiContext: ['type' => 'array', 'items' => ['type' => 'object', 'required' => ['id', 'name', 'mime', 'bytes', 'url'], 'properties' => ['id' => ['type' => 'string', 'format' => 'uuid'], 'name' => ['type' => 'string', 'description' => 'The sanitized name of the client; display text, to be escaped.'], 'mime' => ['type' => 'string'], 'bytes' => ['type' => 'integer'], 'url' => ['type' => 'string', 'description' => 'Download for staff with `contact.read`, as an attachment.']]], 'description' => 'Files the visitor attached; empty unless the build-out accepts attachments.'])]
        public array $attachments = [],
        public ?string $restorationStatus = null,
        public bool $unreadReply = false,
        public bool $replyWarning = false,
        public ?string $replyUpdatedAt = null,
    ) {
        $this->greeting = (['en' => 'Hello', 'de' => 'Guten Tag', 'pl' => 'Dzień dobry', 'fr' => 'Bonjour', 'es' => 'Hola', 'nl' => 'Goedendag', 'it' => 'Buongiorno'][$locale] ?? 'Hello') . ' ' . $name . ',';
        $this->mailLanguage = $locale;
    }

    public static function of(ContactRequestView $request): self
    {
        return new self($request->id, $request->name, $request->email, $request->subject, $request->message, $request->locale, $request->status, $request->extra, $request->createdAt->format(\DATE_ATOM), $request->assignee, array_map(
            static fn (ContactAttachmentView $file): array => ['id' => $file->id, 'name' => $file->name, 'mime' => $file->mime, 'bytes' => $file->bytes, 'url' => '/api/admin/contact-requests/' . $request->id . '/attachments/' . $file->id],
            $request->attachments,
        ), $request->restorationStatus, $request->unreadReply, $request->replyWarning, $request->replyUpdatedAt);
    }
}
