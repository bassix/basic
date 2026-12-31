<?php

declare(strict_types=1);

namespace App\Core\Mail\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Delete;
use ApiPlatform\Metadata\Get;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Parameter;
use ApiPlatform\OpenApi\Model\Response;
use App\Core\Mail\Presentation\Api\MailDeliverabilityState;

/** Admin-only deliverability views (R-33-35, R-33-31, R-30-02): DNS diagnostics of the sending domain and the suppression list. */
#[ApiResource(shortName: 'MailDeliverability', operations: [
    new Get(uriTemplate: '/admin/mail/diagnostics', defaults: ['_action' => 'mail.accounts.read'], stateless: false, normalizationContext: ['skip_null_values' => false], provider: MailDeliverabilityState::class),
    new Get(uriTemplate: '/admin/mail/suppressions', defaults: ['_action' => 'mail.accounts.read'], stateless: false, openapi: new Operation(
        responses: ['422' => new Response('Invalid page or size; application/problem+json with code validation and field violations. Parameters must be canonical positive decimal integers within the documented bounds; arrays, empty values, signs, whitespace and fractions are rejected before queries.')],
        description: 'Requires mail.accounts.read before rows or totals are read. Active suppressions ordered by createdAt DESC, id DESC. Returns items, total, page, pages (0 for an empty result) and effective size; missing page defaults to 1 and missing size to 25. Empty and out-of-range pages return 200 with empty items, the requested page and complete authorized totals. newsletterHeld is independent of the page. Erased addresses remain null; retained identity hashes are never exposed.',
        parameters: [
            new Parameter('page', 'query', 'Page number.', schema: ['type' => 'integer', 'minimum' => 1, 'maximum' => 100000, 'default' => 1]),
            new Parameter('size', 'query', 'Rows per page.', schema: ['type' => 'integer', 'enum' => [20, 25, 50, 100], 'default' => 25]),
        ],
    ), normalizationContext: ['skip_null_values' => false], provider: MailDeliverabilityState::class),
    new Delete(uriTemplate: '/admin/mail/newsletter-hold', defaults: ['_action' => 'mail.accounts.write', '_fresh_password' => true], stateless: false, status: 204, read: false, deserialize: false, validate: false, processor: MailDeliverabilityState::class),
    new Delete(uriTemplate: '/admin/mail/suppressions/{id}', defaults: ['_action' => 'mail.accounts.write', '_fresh_password' => true], requirements: ['id' => '[0-9a-fA-F-]{36}'], stateless: false, status: 204, read: false, deserialize: false, validate: false, processor: MailDeliverabilityState::class),
])]
final readonly class MailDeliverability
{
    /**
     * @param list<array{name:string,state:string,code:string}>|null                                       $checks
     * @param list<string>|null                                                                            $warnings
     * @param list<array{id:string,address:?string,reason:string,statusCode:string,createdAt:string}>|null $items
     */
    public function __construct(
        public ?string $domain = null,
        public ?string $selector = null,
        public ?array $checks = null,
        public ?array $warnings = null,
        public ?string $note = null,
        public ?array $items = null,
        public ?bool $newsletterHeld = null,
        #[ApiProperty(description: 'Complete active suppression count; null for diagnostics.')]
        public ?int $total = null,
        #[ApiProperty(description: 'Requested suppression page, including out-of-range pages; null for diagnostics.')]
        public ?int $page = null,
        #[ApiProperty(description: 'Number of suppression pages, zero when total is zero; null for diagnostics.')]
        public ?int $pages = null,
        #[ApiProperty(description: 'Effective page size (20, 25, 50 or 100); null for diagnostics.')]
        public ?int $size = null,
    ) {
    }
}
