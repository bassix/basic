<?php

declare(strict_types=1);

namespace App\Core\Insights\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Post;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Response;
use App\Core\Insights\Presentation\Api\TelemetryProcessor;

/**
 * The closed message of `POST /api/telemetry` (R-34-05). The processor reads the body as raw JSON (size and media type
 * first); this class is the documented contract.
 */
#[ApiResource(shortName: 'UsageEvent', operations: [new Post(
    uriTemplate: '/telemetry',
    status: 202,
    openapi: new Operation(
        responses: [
            '202' => new Response('Counted, or not counted: the answer is the same for a request that sends `Sec-GPC: 1` or `DNT: 1`, for a bot and for a counted visit, and has no body.'),
            '403' => new Response('The `Origin` is not the site, or the content type is not `application/json`. Nothing is read.', new \ArrayObject(self::PROBLEM)),
            '404' => new Response('The usage statistics are switched off.', new \ArrayObject(self::PROBLEM)),
            '413' => new Response('The body exceeds 4 KiB; nothing is read.', new \ArrayObject(self::PROBLEM)),
            '415' => new Response('The content type is not `application/json`.', new \ArrayObject(self::PROBLEM)),
            '422' => new Response('The message does not have the documented shape: an unknown field, a wrong type, a path with a query or fragment, a referrer that is not a bare host name. `violations` names the fields; no input is echoed.', new \ArrayObject(self::PROBLEM)),
            '429' => new Response('120 messages a minute per client or the global budget are used up: `Retry-After` names the seconds to wait.', new \ArrayObject(self::PROBLEM)),
        ],
        summary: 'Counts one page view or one missing page, cookieless and aggregate only.',
        description: 'No cookie is read or set, the answer is `no-store`. Only counters per day are stored: no address, User-Agent, query string, cookie or user identifier, not even hashed (R-95-80..86). A request with `Sec-GPC: 1` or `DNT: 1` is answered but not counted.',
    ),
    output: false,
    read: false,
    deserialize: false,
    validate: false,
    processor: TelemetryProcessor::class,
)])]
final readonly class UsageEvent
{
    private const array PROBLEM = ['application/problem+json' => ['schema' => ['$ref' => '#/components/schemas/Error']]];

    public function __construct(
        #[ApiProperty(required: true, openapiContext: ['enum' => ['pageview', 'notfound']])]
        public string $event,
        #[ApiProperty(required: true, openapiContext: ['maxLength' => 200, 'description' => 'The route path without query and fragment: a language prefix, at most seven segments of letters, digits and `._~-`. A missing page may omit the prefix.'])]
        public string $path,
        #[ApiProperty(openapiContext: ['maxLength' => 253, 'description' => 'Only for the first page of a visit: the bare host name of the referring site, never a URL.'])]
        public ?string $referrer = null,
    ) {
    }
}
