<?php

declare(strict_types=1);

namespace App\Core\Identity\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Parameter;
use App\Core\Identity\Presentation\Api\StaffAccountListProvider;

/** The admins' user list (R-32-34): normal accounts, oldest first (includeTrash is explicit); staff without `users.read` get 403 without data. */
#[ApiResource(shortName: 'StaffAccountList', operations: [new Get(
    uriTemplate: '/admin/users',
    defaults: ['_action' => 'users.read'],
    stateless: false,
    openapi: new Operation(
        summary: 'Complete directory for existing picker callers when page and size are absent; otherwise a bounded, filtered admin page with total, page, pages and view counts. A page beyond the last returns 200 with an empty items list. Lists staff accounts with status, profiles, last sign-in and invitation state; optional filters `q` (name or address, up to 100 characters), `profile` (`ROLE_ADMIN`, `ROLE_EDITORIAL`, `ROLE_CONTACT`) and `status` (`pending`, `active`, `deactivated`, `trash`); invalid ordering or paging is 422; invalid legacy filters are 400.',
        parameters: [
            new Parameter('page', 'query', description: 'Optional flat-list page; omit with size for the complete directory.', schema: ['type' => 'integer', 'minimum' => 1, 'maximum' => 999999]),
            new Parameter('size', 'query', description: 'Optional flat-list size; the default when only page is present is 20.', schema: ['type' => 'integer', 'enum' => [20, 25, 50, 100]]),
            new Parameter('sort', 'query', schema: ['type' => 'string', 'enum' => ['created', 'name', 'email', 'state', 'lastLogin'], 'default' => 'created']),
            new Parameter('direction', 'query', schema: ['type' => 'string', 'enum' => ['asc', 'desc'], 'default' => 'asc']),
            new Parameter('q', 'query', description: 'Plain text found in the name or the address, case-insensitive.', schema: ['type' => 'string', 'maxLength' => 100]),
            new Parameter('profile', 'query', schema: ['type' => 'string', 'enum' => ['ROLE_ADMIN', 'ROLE_EDITORIAL', 'ROLE_CONTACT']]),
            new Parameter('includeTrash', 'query', description: 'Explicitly include accounts in the trash; normal lists exclude them.', schema: ['type' => 'string', 'enum' => ['0', '1'], 'default' => '0']),
            new Parameter('status', 'query', schema: ['type' => 'string', 'enum' => ['pending', 'active', 'deactivated', 'trash']]),
        ],
    ),
    normalizationContext: ['skip_null_values' => false],
    provider: StaffAccountListProvider::class,
)])]
final readonly class StaffAccountList
{
    /** @param list<StaffAccount> $items */
    public function __construct(
        #[ApiProperty(required: true, openapiContext: ['type' => 'array', 'items' => ['$ref' => '#/components/schemas/StaffAccount']])]
        public array $items,
        public ?int $total = null,
        public ?int $page = null,
        public ?int $pages = null,
        public ?int $size = null,
        /** @var array<string,int> */
        public array $counts = [],
    ) {
    }
}
