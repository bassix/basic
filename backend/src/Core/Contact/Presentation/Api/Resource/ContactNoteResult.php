<?php

declare(strict_types=1);

namespace App\Core\Contact\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Post;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\RequestBody;
use App\Core\Contact\Application\ContactActivityView;
use App\Core\Contact\Application\ContactStaff;
use App\Core\Contact\Presentation\Api\ContactNoteProcessor;

#[ApiResource(operations: [
    new Post(uriTemplate: '/admin/contact-requests/{id}/notes', defaults: ['_action' => 'contact.reply', '_fresh_password' => false], stateless: false, status: 201, openapi: new Operation(summary: 'Adds an internal note. No mail is created.', requestBody: new RequestBody('Stable retry id and note text.', new \ArrayObject(['application/json' => ['schema' => ['type' => 'object', 'required' => ['id', 'message'], 'additionalProperties' => false, 'properties' => ['id' => ['type' => 'string', 'format' => 'uuid'], 'message' => ['type' => 'string', 'maxLength' => 5000]]]]]), true)), read: false, deserialize: false, validate: false, processor: ContactNoteProcessor::class),
])]
final readonly class ContactNoteResult
{
    public function __construct(public string $id, public string $kind, public ?string $message, public ?string $status, public ?ContactStaff $author, public string $createdAt)
    {
    }

    public static function of(ContactActivityView $view): self
    {
        return new self($view->id, $view->kind, $view->message, $view->status, $view->author, $view->createdAt);
    }
}
