<?php

declare(strict_types=1);

namespace App\Core\Contact\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Post;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\RequestBody;
use App\Core\Contact\Presentation\Api\ContactReplyProcessor;

#[ApiResource(operations: [
    new Post(uriTemplate: '/admin/contact-requests/{id}/reply-preview', defaults: ['_action' => 'contact.reply', '_fresh_password' => false], stateless: false, status: 200, openapi: new Operation(requestBody: new RequestBody('The editable body and stable retry ID; recipient and subject come from the stored request. The raw JSON body is capped independently at 100000 bytes (413): a client that escapes Unicode can exceed it before reaching 20000 characters.', new \ArrayObject(['application/json' => ['schema' => ['type' => 'object', 'additionalProperties' => false, 'required' => ['id', 'message'], 'properties' => ['id' => ['type' => 'string', 'format' => 'uuid'], 'message' => ['type' => 'string', 'minLength' => 1, 'maxLength' => 20000], 'quote' => ['type' => 'boolean', 'default' => true, 'description' => 'Append the original request below the editable answer.']]]]]), true)), read: false, deserialize: false, validate: false, processor: ContactReplyProcessor::class),
])]
final readonly class ContactReplyPreview
{
    public function __construct(public string $subject, public string $html, public string $text)
    {
    }
}
