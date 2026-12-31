<?php

declare(strict_types=1);

namespace App\Core\Blog\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use ApiPlatform\Metadata\Post;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Parameter;
use ApiPlatform\OpenApi\Model\RequestBody;
use App\Core\Blog\Presentation\Api\ContentLanguageState;

#[ApiResource(operations: [
    new Get(uriTemplate: '/admin/content/{id}/languages', uriVariables: ['id'], defaults: ['_action' => 'blog.read'], stateless: false, openapi: new Operation(summary: 'The publication state of every site language of a page or a blog post (R-32-30), for the language strip: state, version, scheduled and published time, unpublished changes and the states it may change to. A content without stored states shows the states derived from its post-level status.', parameters: [new Parameter('id', 'path', schema: ['type' => 'string', 'format' => 'uuid'])]), provider: ContentLanguageState::class),
    new Post(uriTemplate: '/admin/content/{id}/languages/{locale}/state', uriVariables: ['id', 'locale'], defaults: ['_action' => 'blog.write', '_fresh_password' => false], stateless: false, status: 200, openapi: new Operation(summary: 'Change the state of one language (R-32-33). Transitions outside the table answer 422 transition_not_allowed, a scheduled time that is not in the future 422 not_in_future, a missing working copy 422 no_translation, a stale version 409. Publishing, scheduling and unpublishing need content.publish, not planned and absent need content.language.manage (403 otherwise). Optional releaseMedia (max 200 unique id/version items) only with published or scheduled; each file needs media.publish (403). Images must be referenced by this language (422 not_referenced otherwise). Publish releases atomically now; scheduling validates now and at T re-checks the scheduling account permissions, readiness and current draft references before releasing. Lost authority returns the language to draft with publishFailure release_not_permitted. 422 violations name releaseMedia.<id> and include references. Body limit 32768 bytes.', parameters: [new Parameter('id', 'path', schema: ['type' => 'string', 'format' => 'uuid']), new Parameter('locale', 'path', schema: ['type' => 'string', 'enum' => ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it']])], requestBody: new RequestBody('Target state and, for scheduled, the publication time.', new \ArrayObject(['application/json' => ['schema' => self::STATE_INPUT]]), true)), read: false, deserialize: false, validate: false, processor: ContentLanguageState::class),
], normalizationContext: ['skip_null_values' => false])]
final readonly class ContentLanguages
{
    public const array STATE_INPUT = [
        'type'       => 'object', 'additionalProperties' => false, 'required' => ['to'],
        'properties' => [
            'to'        => ['type' => 'string', 'enum' => ['absent', 'not_planned', 'draft', 'scheduled', 'published']],
            'listingId' => BlogRecord::LISTING_ID, 'releaseMedia' => BlogRecord::RELEASE_MEDIA,
            'publishAt' => ['type' => 'string', 'format' => 'date-time', 'description' => 'Only with scheduled; must be in the future.'],
            'version'   => ['type' => 'integer', 'minimum' => 0, 'description' => 'The version of the language state the client saw; a different one answers 409.'],
        ],
    ];

    /** @param list<array<string, mixed>> $languages */
    public function __construct(public array $languages)
    {
    }
}
