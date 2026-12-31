<?php

declare(strict_types=1);

namespace App\Core\Site\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Delete;
use ApiPlatform\Metadata\Get;
use ApiPlatform\Metadata\Post;
use ApiPlatform\Metadata\Put;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Parameter;
use ApiPlatform\OpenApi\Model\RequestBody;
use App\Core\Site\Presentation\Api\NavigationState;

#[ApiResource(operations: [
    new Get(uriTemplate: '/admin/navigation', defaults: ['_action' => 'navigation.write'], stateless: false, openapi: new Operation(summary: 'Navigation entries with nullable contentTrashed markers for managed targets. Reading the flag needs blog.read; public navigation omits trashed targets.', parameters: [new Parameter('root', 'query', 'Selected Navigation root; omission always means nav:main. Entry, parent and sibling IDs must belong to this same root.', schema: ['type' => 'string', 'pattern' => '^[a-z][a-z0-9:._-]{0,63}$'])]), normalizationContext: ['skip_null_values' => false], provider: NavigationState::class),
    new Post(uriTemplate: '/admin/navigation', defaults: ['_action' => 'navigation.write', '_fresh_password' => false], stateless: false, status: 200, openapi: new Operation(parameters: [new Parameter('root', 'query', 'Selected Navigation root; omission always means nav:main. Entry, parent and sibling IDs must belong to this same root.', schema: ['type' => 'string', 'pattern' => '^[a-z][a-z0-9:._-]{0,63}$'])], requestBody: new RequestBody('Save an entry using the current whole-menu revision. Stale revisions return409.', new \ArrayObject(['application/json' => ['schema' => self::ENTRY_INPUT]]), true)), normalizationContext: ['skip_null_values' => false], read: false, deserialize: false, validate: false, processor: NavigationState::class),
    new Put(uriTemplate: '/admin/navigation/{id}', uriVariables: ['id'], defaults: ['_action' => 'navigation.write', '_fresh_password' => false], stateless: false, openapi: new Operation(parameters: [new Parameter('root', 'query', 'Selected Navigation root; omission always means nav:main. Entry, parent and sibling IDs must belong to this same root.', schema: ['type' => 'string', 'pattern' => '^[a-z][a-z0-9:._-]{0,63}$'])], requestBody: new RequestBody('Replace labels and target with the current whole-menu revision. Missing parentId keeps the current parent.', new \ArrayObject(['application/json' => ['schema' => self::ENTRY_INPUT]]), true)), normalizationContext: ['skip_null_values' => false], read: false, deserialize: false, validate: false, processor: NavigationState::class),
    new Post(uriTemplate: '/admin/navigation/{id}/move', uriVariables: ['id'], defaults: ['_action' => 'navigation.write', '_fresh_password' => false], stateless: false, status: 200, openapi: new Operation(parameters: [new Parameter('root', 'query', 'Selected Navigation root; omission always means nav:main. Entry, parent and sibling IDs must belong to this same root.', schema: ['type' => 'string', 'pattern' => '^[a-z][a-z0-9:._-]{0,63}$'])], requestBody: new RequestBody('Move a subtree before a sibling; null beforeId appends. Null parentId means the root. Cycles are rejected.', new \ArrayObject(['application/json' => ['schema' => self::MOVE_INPUT]]), true)), normalizationContext: ['skip_null_values' => false], read: false, deserialize: false, validate: false, processor: NavigationState::class),
    new Delete(uriTemplate: '/admin/navigation/{id}', uriVariables: ['id'], defaults: ['_action' => 'navigation.write', '_fresh_password' => true], stateless: false, openapi: new Operation(summary: 'Remove one confirmed entry and promote its children.', parameters: [new Parameter('root', 'query', 'Selected Navigation root; omission always means nav:main. Entry, parent and sibling IDs must belong to this same root.', schema: ['type' => 'string', 'pattern' => '^[a-z][a-z0-9:._-]{0,63}$']), new Parameter('revision', 'query', 'Current whole-menu revision.', required: true, schema: ['type' => 'integer', 'minimum' => 0]), new Parameter('confirmMembershipRemoval', 'query', 'Explicitly acknowledge permanent removal of saved listing selections when their last placement is removed.', schema: ['type' => 'boolean']), new Parameter('confirmPaths', 'query', 'Explicitly acknowledge withdrawal or change of published URLs.', schema: ['type' => 'boolean']), new Parameter('confirm', 'query', 'Explicit confirmation; must be true.', required: true, schema: ['type' => 'boolean'])]), read: false, deserialize: false, validate: false, processor: NavigationState::class),
])]
final readonly class NavigationAdmin
{
    private const array MOVE_INPUT = ['type' => 'object', 'additionalProperties' => false, 'required' => ['revision'], 'properties' => [
        'revision' => ['type' => 'integer', 'minimum' => 0], 'parentId' => ['type' => ['string', 'null'], 'format' => 'uuid'], 'beforeId' => ['type' => ['string', 'null'], 'format' => 'uuid'],
    ]];
    private const array ENTRY_INPUT = ['type' => 'object', 'additionalProperties' => false, 'required' => ['revision', 'labels', 'target', 'visible', 'newTab'], 'properties' => [
        'revision' => ['type' => 'integer', 'minimum' => 0], 'parentId' => ['type' => ['string', 'null'], 'format' => 'uuid'],
        'labels'   => ['type' => 'object', 'minProperties' => 1, 'maxProperties' => 7, 'propertyNames' => ['enum' => ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it']], 'additionalProperties' => ['type' => 'string', 'minLength' => 1, 'maxLength' => 120]],
        'target'   => ['type' => 'object', 'additionalProperties' => false, 'required' => ['type', 'value'], 'properties' => ['type' => ['type' => 'string', 'enum' => ['page', 'category', 'link']], 'value' => ['type' => 'string', 'maxLength' => 2048]]],
        'visible'  => ['type' => 'boolean'], 'newTab' => ['type' => 'boolean', 'description' => 'Only valid for an external HTTPS target.'],
    ]];

    /** @param list<array<string, mixed>> $items
     * @param list<array{id: string, labels: array<string, string>, paths: array<string, string>}> $categories
     * @param list<array<string, mixed>> $preview */
    public function __construct(public int $revision, public array $items, public array $categories, public array $preview)
    {
    }
}
