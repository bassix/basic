<?php

declare(strict_types=1);

namespace App\Core\Contact\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Parameter;
use App\Core\Contact\Presentation\Api\ContactActivityProvider;

/** Page 1 is newest. `before` with the oldest entry on the screen loads what is older, whatever was added meanwhile;
 * `total` and `pages` then count only that. Each page follows mail time and then insertion order.
 * The initial request is excluded. Permissions filter replies and notes before counting/paging.
 */
#[ApiResource(operations: [new Get(uriTemplate: '/admin/contact-requests/{id}/conversation', defaults: ['_action' => 'contact.read'], stateless: false, openapi: new Operation(parameters: [new Parameter(name: 'page', in: 'query', description: 'Newest window is 1; increment for older entries.', schema: ['type' => 'integer', 'minimum' => 1, 'maximum' => 999999, 'default' => 1]), new Parameter(name: 'before', in: 'query', description: 'An entry of this conversation as `kind:id`, both as in `items`: only older entries are counted and paged. The id alone is not enough, a note and a reply may share one. Anything else answers 422.', schema: ['type' => 'string', 'example' => 'note:0195a1c2-7b1e-7c3d-9a4f-2b6c8d0e1f23']), new Parameter(name: 'limit', in: 'query', description: 'Clamped to 1–50.', schema: ['type' => 'integer', 'minimum' => 1, 'maximum' => 50, 'default' => 20])]), provider: ContactActivityProvider::class)])]
final readonly class ContactConversationPage
{
    /** @param list<array<string,mixed>> $items */
    public function __construct(
        #[ApiProperty(openapiContext: ['type' => 'array', 'items' => ['type' => 'object', 'required' => ['id', 'kind', 'message', 'author', 'createdAt', 'status'], 'properties' => [
            'id'             => ['type' => 'string', 'format' => 'uuid'], 'kind' => ['type' => 'string', 'enum' => ['customerReply', 'reply', 'note', 'status', 'assignment', 'trash', 'restore']],
            'message'        => ['type' => ['string', 'null']], 'author' => ['anyOf' => [['$ref' => '#/components/schemas/ContactStaff'], ['type' => 'null']]], 'createdAt' => ['type' => 'string', 'format' => 'date-time'],
            'status'         => ['type' => ['string', 'null'], 'description' => 'State change: new/read/done/spam/trash; restore records the prior state. Reply: queued/sending/accepted/failed/cancelled/unknown; customer reply: received; otherwise null.'],
            'assigned'       => ['type' => 'boolean', 'description' => 'Assignment fact survives deletion of its assignee.'],
            'answer'         => ['type' => 'string', 'description' => 'Reply body without the server-added quote.'], 'quoted' => ['type' => 'boolean'],
            'assignee'       => ['anyOf' => [['$ref' => '#/components/schemas/ContactStaff'], ['type' => 'null']]], 'subject' => ['type' => 'string'], 'direction' => ['type' => 'string', 'enum' => ['incoming', 'outgoing']],
            'replyUpdatedAt' => ['type' => 'string', 'format' => 'date-time', 'description' => 'Unread revision on the last imported customer reply only.'],
            'reportedFrom'   => ['type' => ['string', 'null']], 'attachmentPresent' => ['type' => 'boolean'], 'attachments' => ContactReplyResult::FILES, 'attachmentCount' => ['type' => 'integer'], 'automatic' => ['type' => 'boolean'], 'textState' => ContactReplyResult::TEXT, 'attachmentSummary' => ['type' => ['string', 'null']], 'cancellationReason' => ['type' => ['string', 'null'], 'enum' => ['contact_trashed', null]],
        ]]])]
        public array $items,
        public int $total,
        public int $page,
        public int $pages,
    ) {
    }
}
