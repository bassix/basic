<?php

declare(strict_types=1);

namespace App\Core\Site\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use ApiPlatform\Metadata\Post;
use ApiPlatform\Metadata\Put;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Parameter;
use ApiPlatform\OpenApi\Model\RequestBody;
use ApiPlatform\OpenApi\Model\Response;
use App\Core\Site\Application\ReadLegalDocuments;
use App\Core\Site\Presentation\Api\LegalAdminProcessor;
use App\Core\Site\Presentation\Api\LegalAdminProvider;

/**
 * One revision of a legal document with its Markdown source (SR-07, `legal.read`). `version` is the token for
 * `expectedVersion` of the writes; `revision` is the number of the revision within its kind and locale. A draft is
 * `outdated` when the live revision is not the one it was based on: publishing it is refused.
 */
#[ApiResource(shortName: 'LegalRevisionView', operations: [
    new Get(
        uriTemplate: '/admin/legal/revisions/{id}',
        uriVariables: ['id'],
        defaults: ['_action' => 'legal.read'],
        requirements: ['id' => '[^/]+'],
        stateless: false,
        openapi: new Operation(
            responses: ['404' => new Response('No such revision.')],
            summary: 'Reads one revision of a legal document, drafts included.',
            description: 'Responses are `no-store`.',
            parameters: [new Parameter('id', 'path', required: true, schema: ['type' => 'string'])],
        ),
        provider: LegalAdminProvider::class,
    ),
    new Post(
        uriTemplate: '/admin/legal/{kind}/{locale}/drafts',
        uriVariables: ['kind', 'locale'],
        defaults: ['_action' => 'legal.write', '_fresh_password' => false],
        requirements: ['kind' => '[^/]+', 'locale' => '[^/]+'],
        stateless: false,
        status: 201,
        openapi: new Operation(
            responses: [
                '404' => new Response('Unknown kind or language.'),
                '409' => new Response('Another editor took the revision number, or the live revision is not `baseRevision` (`version_conflict`, with `currentVersion` null and `liveRevision`); nothing was written.', new \ArrayObject(self::PROBLEM)),
                '413' => new Response('The request exceeds 1.6 MiB; nothing is read.'),
                '422' => new Response('`invalid_request` for a body that is not `{title, body}` with an optional `baseRevision`; `validation` with `violations` (`field` title, body or baseRevision; `code` required, invalid or heading: the body starts its own `#` heading, the title is the page heading).', new \ArrayObject(self::PROBLEM)),
            ],
            summary: 'Creates a draft of a legal document, based on the revision that is live now.',
            requestBody: new RequestBody('`title` (one line, up to 200 characters), `body` (Markdown, up to 256 KiB, no heading of its own) and optionally `baseRevision`: the live revision number the editor started from (0: none), refused with 409 when another one is live now.', new \ArrayObject(['application/json' => ['schema' => ['type' => 'object', 'additionalProperties' => false, 'required' => ['title', 'body'], 'properties' => ['title' => ['type' => 'string'], 'body' => ['type' => 'string'], 'baseRevision' => ['type' => 'integer', 'minimum' => 0]]]]]), true),
        ),
        read: false,
        deserialize: false,
        validate: false,
        processor: LegalAdminProcessor::class,
    ),
    new Put(
        uriTemplate: '/admin/legal/revisions/{id}',
        uriVariables: ['id'],
        defaults: ['_action' => 'legal.write', '_fresh_password' => false],
        requirements: ['id' => '[^/]+'],
        stateless: false,
        openapi: new Operation(
            responses: [
                '404' => new Response('No such revision.'),
                '409' => new Response('The draft changed, was published or is not a draft any more (`version_conflict`, with `currentVersion` and `liveRevision`); nothing was written, the editor starts from the current text.', new \ArrayObject(self::PROBLEM)),
                '413' => new Response('The request exceeds 1.6 MiB; nothing is read.'),
                '422' => new Response('`invalid_request` for a body that is not exactly `{title, body, expectedVersion}`; `validation` with `violations` as on the draft creation, or `expectedVersion` invalid.', new \ArrayObject(self::PROBLEM)),
            ],
            summary: 'Revises a draft; `expectedVersion` is the `version` the editor saw.',
            requestBody: new RequestBody('`title`, `body` and `expectedVersion`.', new \ArrayObject(['application/json' => ['schema' => ['type' => 'object', 'additionalProperties' => false, 'required' => ['title', 'body', 'expectedVersion'], 'properties' => ['title' => ['type' => 'string'], 'body' => ['type' => 'string'], 'expectedVersion' => ['type' => 'integer', 'minimum' => 1]]]]]), true),
        ),
        read: false,
        deserialize: false,
        validate: false,
        processor: LegalAdminProcessor::class,
    ),
    new Post(
        uriTemplate: '/admin/legal/revisions/{id}/publish',
        uriVariables: ['id'],
        defaults: ['_action' => 'legal.publish', '_fresh_password' => false],
        requirements: ['id' => '[^/]+'],
        stateless: false,
        status: 200,
        openapi: new Operation(
            responses: [
                '404' => new Response('No such revision.'),
                '409' => new Response('The draft changed, was published meanwhile, or the live revision is not the base of the draft (`version_conflict`, with `currentVersion` and `liveRevision`); the live revision stays.', new \ArrayObject(self::PROBLEM)),
                '422' => new Response('`invalid_request` for a body that is not exactly `{expectedVersion}`; `validation` for an invalid `expectedVersion`.', new \ArrayObject(self::PROBLEM)),
            ],
            summary: 'Publishes a draft; it replaces the live revision of its kind and language.',
            requestBody: new RequestBody('`expectedVersion`, the `version` the editor saw.', new \ArrayObject(['application/json' => ['schema' => ['type' => 'object', 'additionalProperties' => false, 'required' => ['expectedVersion'], 'properties' => ['expectedVersion' => ['type' => 'integer', 'minimum' => 1]]]]]), true),
        ),
        read: false,
        deserialize: false,
        validate: false,
        processor: LegalAdminProcessor::class,
    ),
])]
final readonly class LegalRevisionView
{
    public const array PROBLEM = ['application/problem+json' => ['schema' => ['$ref' => '#/components/schemas/Error']]];

    public const array KIND = ['type' => 'string', 'enum' => ReadLegalDocuments::KINDS];

    public const array LOCALE = ['type' => 'string', 'enum' => ReadLegalDocuments::LOCALES];

    public function __construct(
        #[ApiProperty(required: true)]
        public string $id,
        #[ApiProperty(required: true, openapiContext: self::KIND)]
        public string $kind,
        #[ApiProperty(required: true, openapiContext: self::LOCALE)]
        public string $locale,
        #[ApiProperty(required: true, openapiContext: ['description' => 'Number of the revision within kind and locale.'])]
        public int $revision,
        #[ApiProperty(required: true, openapiContext: ['description' => 'Version of this row; send it as `expectedVersion` when writing.'])]
        public int $version,
        #[ApiProperty(required: true, openapiContext: ['enum' => ['draft', 'published']])]
        public string $state,
        #[ApiProperty(required: true, openapiContext: ['description' => 'True for the one revision the public pages show.'])]
        public bool $live,
        #[ApiProperty(required: true, openapiContext: ['description' => 'A draft whose base is not the live revision cannot be published.'])]
        public bool $outdated,
        #[ApiProperty(required: true, openapiContext: ['description' => 'Revision number that was live when the draft was created (0: none).'])]
        public int $baseRevision,
        #[ApiProperty(required: true)]
        public string $title,
        #[ApiProperty(openapiContext: ['description' => 'Markdown source; absent in lists.'])]
        public ?string $body,
        #[ApiProperty(required: true)]
        public string $authorId,
        #[ApiProperty(required: true, openapiContext: ['format' => 'date-time'])]
        public string $createdAt,
        #[ApiProperty(required: true, openapiContext: ['format' => 'date-time'])]
        public string $updatedAt,
        #[ApiProperty(required: true, openapiContext: ['format' => 'date-time', 'nullable' => true])]
        public ?string $publishedAt,
    ) {
    }
}
