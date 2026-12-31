<?php

declare(strict_types=1);

namespace App\Core\Site\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Delete;
use ApiPlatform\Metadata\Get;
use ApiPlatform\Metadata\Post;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Parameter;
use ApiPlatform\OpenApi\Model\RequestBody;
use App\Core\Site\Presentation\Api\ContentState;

#[ApiResource(operations: [
    new Get(uriTemplate: '/admin/content', defaults: ['_action' => 'blog.read'], stateless: false, openapi: new Operation(summary: 'Pages and posts with language states and placements. Default excludes trash; status=trash selects only trash. trashTotal uses the same search/kind/language/tag/notPlaced filters, ignoring status, with its own trashTruncated cap indicator.', parameters: [
        new Parameter('search', 'query', 'Server-side, case-insensitive search over title, teaser and body in all languages; at most 100 characters.', schema: ['type' => 'string', 'maxLength' => 100]),
        new Parameter('status', 'query', schema: ['type' => 'string', 'enum' => ['draft', 'scheduled', 'published', 'expired', 'trash']]),
        new Parameter('language', 'query', schema: ['type' => 'string', 'enum' => ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it']]),
        new Parameter('kind', 'query', 'Tab filter: Pages or posts.', schema: ['type' => 'string', 'enum' => ['page', 'post']]),
        new Parameter('tag', 'query', 'Only posts with this tag UUID. An unknown tag returns an empty list. Requires blog.read.', schema: ['type' => 'string', 'format' => 'uuid']),
        new Parameter('notPlaced', 'query', 'Only content that has no placement in any structure root.', schema: ['type' => 'boolean']),
        new Parameter('sort', 'query', 'Default publication for kind=post, otherwise changed. Publication compares instants, missing dates last, then ID descending.', schema: ['type' => 'string', 'enum' => ['title', 'languages', 'status', 'appearsIn', 'changed', 'publication']]),
        new Parameter('direction', 'query', 'Default desc.', schema: ['type' => 'string', 'enum' => ['asc', 'desc']]),
        new Parameter('page', 'query', schema: ['type' => 'integer', 'minimum' => 1, 'maximum' => 100000]),
        new Parameter('pageSize', 'query', schema: ['type' => 'integer', 'minimum' => 1, 'maximum' => 100]),
    ]), provider: ContentState::class),
    new Get(uriTemplate: '/admin/content/{id}', uriVariables: ['id'], defaults: ['_action' => 'blog.read'], stateless: false, openapi: new Operation(summary: 'One page or post with its language states and placements; the same item shape as the list plus routesRevision (empty without navigation.write). 404 for an unknown id.'), output: ContentItem::class, provider: ContentState::class),
    new Post(uriTemplate: '/admin/content/{id}/placements', uriVariables: ['id'], defaults: ['_action' => 'navigation.write', '_fresh_password' => false], stateless: false, status: 200, openapi: new Operation(summary: 'Place content in a structure root at a position. Same lock, transaction and revisions as every structure save.', parameters: [new Parameter('root', 'query', 'Structure root; omitted means nav:main.', schema: ['type' => 'string'])], requestBody: new RequestBody('Editorial write permission is required as well. Published address changes need a confirmed retry.', new \ArrayObject(['application/json' => ['schema' => self::PLACE_INPUT]]), true)), output: PagesAdmin::class, read: false, deserialize: false, validate: false, processor: ContentState::class),
    new Delete(uriTemplate: '/admin/content/{id}/placements/{entryId}', uriVariables: ['id', 'entryId'], defaults: ['_action' => 'navigation.write', '_fresh_password' => true], stateless: false, openapi: new Operation(summary: 'Remove one placement; the content stays.', parameters: [
        new Parameter('root', 'query', 'Structure root; omitted means nav:main.', schema: ['type' => 'string']),
        new Parameter('revision', 'query', 'Current root revision.', required: true, schema: ['type' => 'integer']),
        new Parameter('routesRevision', 'query', 'Current global route catalog digest. Prefix with the positive content version and a colon for conditional removal of the only placement of active content without independent language states.', required: true, schema: ['type' => 'string']),
        new Parameter('confirm', 'query', 'Explicit removal confirmation.', required: true, schema: ['type' => 'boolean']),
        new Parameter('confirmPaths', 'query', 'Acknowledge withdrawal or change of published URLs.', schema: ['type' => 'boolean']),
        new Parameter('confirmMembershipRemoval', 'query', 'Acknowledge removal of saved listing selections when the last placement goes.', schema: ['type' => 'boolean']),
    ]), read: false, deserialize: false, validate: false, processor: ContentState::class),
], normalizationContext: ['skip_null_values' => false])]
final readonly class ContentAdmin
{
    private const array PLACE_INPUT = ['type' => 'object', 'additionalProperties' => false, 'required' => ['revision', 'routesRevision'], 'properties' => ['revision' => ['type' => 'integer', 'minimum' => 0], 'routesRevision' => ['type' => 'string'], 'confirmPaths' => ['type' => 'boolean'], 'parentId' => ['type' => ['string', 'null'], 'format' => 'uuid'], 'beforeId' => ['type' => ['string', 'null'], 'format' => 'uuid']]];

    /** @param list<array<string, mixed>> $items `truncated`: more content matched than the 5000 rows selected by change time or publication order the list covers; total, sort and the not-placed filter then describe only those. */
    public function __construct(public array $items, public int $total, public int $page, public int $pages, public int $pageSize, public string $routesRevision, public bool $truncated = false, public int $trashTotal = 0, public bool $trashTruncated = false)
    {
    }
}
