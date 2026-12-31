<?php

declare(strict_types=1);

namespace App\Core\Site\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use ApiPlatform\Metadata\Post;
use ApiPlatform\Metadata\Put;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\RequestBody;
use App\Core\Site\Presentation\Api\NavigationRootState;

#[ApiResource(operations: [
    new Get(uriTemplate: '/admin/navigation/roots', defaults: ['_action' => 'navigation.write'], stateless: false, provider: NavigationRootState::class),
    new Post(uriTemplate: '/admin/navigation/roots', defaults: ['_action' => 'navigation.write', '_fresh_password' => false], stateless: false, status: 201, openapi: new Operation(summary: 'Create an empty Navigation root. Consumer, purpose and key are server-owned.', requestBody: new RequestBody('Current consumer catalog revision and localized display labels.', new \ArrayObject(['application/json' => ['schema' => self::SAVE_INPUT]]), true)), read: false, deserialize: false, validate: false, processor: NavigationRootState::class),
    new Post(uriTemplate: '/admin/navigation/roots/reorder', uriVariables: [], defaults: ['_action' => 'navigation.write', '_fresh_password' => false], stateless: false, status: 200, openapi: new Operation(requestBody: new RequestBody('Current catalog revision and a complete permutation of root keys.', new \ArrayObject(['application/json' => ['schema' => self::ORDER_INPUT]]), true)), read: false, deserialize: false, validate: false, processor: NavigationRootState::class),
    new Put(uriTemplate: '/admin/navigation/roots/{key}', uriVariables: ['key'], defaults: ['_action' => 'navigation.write', '_fresh_password' => false], requirements: ['key' => '[a-z][a-z0-9:._-]{0,63}'], stateless: false, status: 200, openapi: new Operation(summary: 'Replace localized display labels without changing the technical key or public URLs.', requestBody: new RequestBody('Current catalog revision and replacement display labels.', new \ArrayObject(['application/json' => ['schema' => self::SAVE_INPUT]]), true)), read: false, deserialize: false, validate: false, processor: NavigationRootState::class),
    new Get(uriTemplate: '/admin/navigation/roots/{key}/removal', uriVariables: ['key'], defaults: ['_action' => 'navigation.write'], requirements: ['key' => '[a-z][a-z0-9:._-]{0,63}'], stateless: false, provider: NavigationRootState::class),
    new Post(uriTemplate: '/admin/navigation/roots/{key}/remove', uriVariables: ['key'], defaults: ['_action' => 'navigation.write', '_fresh_password' => true], requirements: ['key' => '[a-z][a-z0-9:._-]{0,63}'], stateless: false, status: 200, openapi: new Operation(summary: 'Remove the selected unbound root or clear the reserved main menu, retaining structural initialization and technical key history.', requestBody: new RequestBody('Tokens from the current effects preview. Only placements in the selected root are removed; target content is retained.', new \ArrayObject(['application/json' => ['schema' => self::REMOVE_INPUT]]), true)), read: false, deserialize: false, validate: false, processor: NavigationRootState::class),
])]
final readonly class NavigationRootCatalog
{
    public const array SAVE_INPUT = ['type' => 'object', 'additionalProperties' => false, 'required' => ['revision', 'labels'], 'properties' => ['revision' => ['type' => 'integer', 'minimum' => 0], 'labels' => ['type' => 'object', 'minProperties' => 1, 'additionalProperties' => false, 'properties' => ['en' => self::LABEL, 'de' => self::LABEL, 'pl' => self::LABEL, 'fr' => self::LABEL, 'es' => self::LABEL, 'nl' => self::LABEL, 'it' => self::LABEL]]]];
    public const array ORDER_INPUT = ['type' => 'object', 'additionalProperties' => false, 'required' => ['revision', 'keys'], 'properties' => ['revision' => ['type' => 'integer', 'minimum' => 0], 'keys' => ['type' => 'array', 'minItems' => 1, 'uniqueItems' => true, 'items' => ['type' => 'string', 'pattern' => '[a-z][a-z0-9:._-]{0,63}']]]];
    public const array REMOVE_INPUT = ['type' => 'object', 'additionalProperties' => false, 'required' => ['revision', 'treeRevision', 'usageRevision', 'confirm'], 'properties' => ['revision' => ['type' => 'integer', 'minimum' => 0], 'treeRevision' => ['type' => 'integer', 'minimum' => 0], 'usageRevision' => ['type' => 'string', 'pattern' => '^[a-f0-9]{64}$'], 'confirmMembershipRemoval' => ['type' => 'boolean', 'description' => 'Explicit acknowledgement of permanent saved-listing-selection removal when the last placement is removed.'], 'confirm' => ['type' => 'boolean', 'enum' => [true]]]];
    private const array LABEL = ['type' => 'string', 'minLength' => 1, 'maxLength' => 120, 'description' => 'Trimmed display text without control characters. Never a URL slug.'];

    /** @param list<array<string, mixed>> $items
     * @param array<string, mixed>|null $removal */
    public function __construct(public int $revision = 0, public array $items = [], public ?array $removal = null)
    {
    }
}
