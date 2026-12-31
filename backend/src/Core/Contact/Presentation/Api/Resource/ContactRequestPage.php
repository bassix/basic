<?php

declare(strict_types=1);

namespace App\Core\Contact\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Parameter;
use ApiPlatform\OpenApi\Model\Response;
use App\Core\Contact\Application\ContactInbox;
use App\Core\Contact\Application\ContactRequestList;
use App\Core\Contact\Presentation\Api\ContactInboxProvider;

/** A page of contact requests (R-32-24, R-32-20): newest first, with the total of the filter and the count per status. */
#[ApiResource(shortName: 'ContactRequestPage', operations: [new Get(
    uriTemplate: '/admin/contact-requests',
    defaults: ['_action' => 'contact.read'],
    stateless: false,
    openapi: new Operation(
        responses: ['422' => new Response('`status`, `page` or `limit` is not one of the documented values: problem `code` `validation` with `violations` (`field`, `code` `invalid`); the input is not echoed.', new \ArrayObject(ContactRequestDetail::PROBLEM))],
        summary: 'Lists contact requests.',
        description: 'Newest first. `page` below 1 counts as 1, `limit` is clamped to 1 to 50 (default 20); a page after the last one is empty. `counts` holds the number of requests per status that match the other filters. Responses are `no-store`.',
        parameters: [
            new Parameter('status', 'query', schema: ['type' => 'string', 'enum' => ['all', 'activity', 'open', 'new', 'read', 'done', 'spam', 'trash']]),
            new Parameter('page', 'query', schema: ['type' => 'integer', 'default' => 1]),
            new Parameter('limit', 'query', schema: ['type' => 'integer', 'default' => ContactInbox::DEFAULT_LIMIT, 'maximum' => ContactInbox::MAX_LIMIT]),
            new Parameter('sort', 'query', schema: ['type' => 'string', 'enum' => self::SORT_FIELDS, 'default' => 'received']),
            new Parameter('direction', 'query', schema: ['type' => 'string', 'enum' => ['asc', 'desc'], 'default' => 'desc']),
            new Parameter('assignment', 'query', schema: ['type' => 'string', 'enum' => ['team', 'mine', 'unassigned'], 'default' => 'team']),
            new Parameter('customer', 'query', schema: ['type' => 'string', 'format' => 'uuid']),
            new Parameter('member', 'query', schema: ['type' => 'string', 'format' => 'uuid']),
            new Parameter('search', 'query', schema: ['type' => 'string', 'maxLength' => 200]),
            new Parameter('from', 'query', schema: ['type' => 'string', 'format' => 'date']),
            new Parameter('to', 'query', schema: ['type' => 'string', 'format' => 'date']),
        ],
    ),
    provider: ContactInboxProvider::class,
)])]
final readonly class ContactRequestPage
{
    public const array SORT_FIELDS = ['name', 'email', 'subject', 'received'];

    /**
     * @param list<ContactRequestSummary> $items
     * @param array<string, int>          $counts
     */
    public function __construct(
        #[ApiProperty(required: true, openapiContext: ['type' => 'array', 'items' => ContactRequestSummary::SCHEMA])]
        public array $items,
        #[ApiProperty(required: true, openapiContext: ['description' => 'Requests matching the filter.'])]
        public int $total,
        #[ApiProperty(required: true, openapiContext: ['minimum' => 1])]
        public int $page,
        #[ApiProperty(required: true, openapiContext: ['minimum' => 1])]
        public int $pages,
        #[ApiProperty(required: true, openapiContext: ['type' => 'object', 'required' => ['open', 'new', 'read', 'done', 'spam', 'trash'], 'properties' => ['open' => ['type' => 'integer'], 'new' => ['type' => 'integer'], 'read' => ['type' => 'integer'], 'done' => ['type' => 'integer'], 'spam' => ['type' => 'integer'], 'trash' => ['type' => 'integer']]])]
        public array $counts,
    ) {
    }

    /** @param ?\Closure(\App\Core\Contact\Application\ContactRequestView): ContactRequestSummary $summary */
    public static function of(ContactRequestList $list, ?\Closure $summary = null): self
    {
        return new self(array_map($summary ?? ContactRequestSummary::of(...), $list->items), $list->total, $list->page, $list->pages, $list->counts);
    }
}
