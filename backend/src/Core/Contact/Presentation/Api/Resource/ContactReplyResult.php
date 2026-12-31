<?php

declare(strict_types=1);

namespace App\Core\Contact\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Post;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\RequestBody;
use App\Core\Contact\Application\ContactReplyView;
use App\Core\Contact\Presentation\Api\ContactReplyProcessor;

#[ApiResource(operations: [
    new Post(uriTemplate: '/admin/contact-requests/{id}/replies', defaults: ['_action' => 'contact.reply', '_fresh_password' => false], stateless: false, status: 202, openapi: new Operation(requestBody: new RequestBody('The editable body and stable retry ID; recipient and subject come from the stored request. The raw JSON body is capped independently at 100000 bytes (413): a client that escapes Unicode can exceed it before reaching 20000 characters.', new \ArrayObject(['application/json' => ['schema' => ['type' => 'object', 'additionalProperties' => false, 'required' => ['id', 'message'], 'properties' => ['id' => ['type' => 'string', 'format' => 'uuid'], 'message' => ['type' => 'string', 'minLength' => 1, 'maxLength' => 20000], 'quote' => ['type' => 'boolean', 'default' => true, 'description' => 'Append the original request below the editable answer.']]]]]), true)), read: false, deserialize: false, validate: false, processor: ContactReplyProcessor::class),
])]
final readonly class ContactReplyResult
{
    public const array FILES = ['type' => 'array', 'description' => 'First 20 files. Bytes estimate the decoded size. Treat names as untrusted text.', 'items' => ['type' => 'object', 'required' => ['name', 'bytes', 'part'], 'properties' => ['name' => ['type' => 'string'], 'bytes' => ['type' => 'integer'], 'part' => ['type' => 'string'], 'type' => ['type' => 'string'], 'encoding' => ['type' => 'integer']]]];
    public const array TEXT = ['type' => 'string', 'enum' => ['complete', 'shortened', 'unreadable'], 'description' => 'Consult the original mailbox for missing text.'];

    /** @param list<array{name:string,bytes:int,part:string,type?:string,encoding?:int}> $attachments */
    public function __construct(public string $id, public string $message, public string $subject, public string $status, public string $createdAt, public ?\App\Core\Contact\Application\ContactStaff $author, public string $direction, public ?string $reportedFrom, public bool $attachmentPresent, #[\ApiPlatform\Metadata\ApiProperty(openapiContext: self::FILES)] public array $attachments = [], public int $attachmentCount = 0, #[\ApiPlatform\Metadata\ApiProperty(openapiContext: self::TEXT)] public string $textState = 'complete', public bool $automatic = false)
    {
    }
    public static function of(ContactReplyView $view): self
    {
        return new self($view->id, $view->message, $view->subject, $view->status, $view->createdAt, $view->author, $view->direction, $view->reportedFrom, $view->attachmentPresent, $view->attachments, $view->attachmentCount, $view->textState, $view->automatic);
    }
}
