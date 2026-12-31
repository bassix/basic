<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Parameter;
use App\Core\CustomerAccount\Application\ManageRegistrations;
use App\Core\CustomerAccount\Presentation\Api\RegistrationAdminProvider;
use App\Core\Shared\Application\AdminListWindow;

/** Registrations nobody has confirmed yet; the counts hold within the current search. */
#[ApiResource(shortName: 'CustomerRegistrationList', operations: [new Get(
    uriTemplate: '/admin/customer-registrations',
    defaults: ['_action' => 'customers.read'],
    stateless: false,
    openapi: new Operation(parameters: [
        new Parameter('page', 'query', schema: ['type' => 'integer', 'minimum' => 1, 'maximum' => 999999, 'default' => 1]),
        new Parameter('size', 'query', schema: ['type' => 'integer', 'enum' => AdminListWindow::SIZES, 'default' => 25]),
        new Parameter('q', 'query', schema: ['type' => 'string', 'maxLength' => ManageRegistrations::SEARCH_MAX]),
        new Parameter('status', 'query', description: 'Empty: everything outside the trash.', schema: ['type' => 'string', 'enum' => ManageRegistrations::VIEWS]),
        new Parameter('sort', 'query', description: '`created` sorts by `pendingSince`, the date the list shows.', schema: ['type' => 'string', 'enum' => ManageRegistrations::SORTS, 'default' => 'created']),
        new Parameter('direction', 'query', schema: ['type' => 'string', 'enum' => ['asc', 'desc'], 'default' => 'desc']),
    ]),
    normalizationContext: ['skip_null_values' => false],
    provider: RegistrationAdminProvider::class,
    extraProperties: CustomerRegistration::AREA,
)])]
final readonly class CustomerRegistrationList
{
    /**
     * @param list<CustomerRegistration> $items
     * @param array<string, int>         $counts
     */
    public function __construct(
        #[ApiProperty(openapiContext: ['type' => 'array', 'items' => ['$ref' => '#/components/schemas/CustomerRegistration']])]
        public array $items,
        public int $total,
        public int $page,
        public int $pages,
        public int $size,
        public array $counts,
    ) {
    }
}
