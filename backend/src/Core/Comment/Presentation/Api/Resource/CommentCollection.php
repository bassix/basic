<?php

declare(strict_types=1);

namespace App\Core\Comment\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Parameter;
use ApiPlatform\OpenApi\Model\Response;
use App\Core\Comment\Application\PublicComment;
use App\Core\Comment\Presentation\Api\CommentProvider;

#[ApiResource(shortName: 'CommentCollection', operations: [new Get(
    uriTemplate: '/comments',
    cacheHeaders: ['public' => true, 'max_age' => 60, 'no_cache' => true, 'etag' => true, 'vary' => ['Accept']],
    openapi: new Operation(
        responses: ['404' => new Response(
            'Module off, content model v3, unknown/unpublished post/language, invalid page or page beyond the last (as for public v4 post listings).',
        )],
        summary: 'Lists approved comment threads of a published post and language.',
        parameters: [
            new Parameter(name: 'post', in: 'query', required: true, schema: ['type' => 'string', 'format' => 'uuid']),
            new Parameter(name: 'locale', in: 'query', required: true, schema: ['type' => 'string']),
            new Parameter(name: 'comments', in: 'query', schema: ['type' => 'integer', 'minimum' => 1, 'default' => 1]),
        ],
    ),
    provider: CommentProvider::class,
)])]
final readonly class CommentCollection
{
    /** @param list<PublicComment> $items */
    public function __construct(
        public string $state,
        public int $count,
        public int $page,
        public int $pages,
        public array $items,
    ) {
    }
}
