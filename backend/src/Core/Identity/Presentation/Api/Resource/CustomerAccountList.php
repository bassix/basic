<?php

declare(strict_types=1);

namespace App\Core\Identity\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Parameter;
use App\Core\Identity\Application\CustomerDirectory;
use App\Core\Identity\Presentation\Api\CustomerAccountProvider;
use App\Core\Shared\Application\AdminListWindow;
use App\Core\Shared\Module\Availability;
use App\Core\Shared\Module\ModuleRegistry;

/** A bounded customer directory, including view counts within the current search and language. */
#[ApiResource(shortName: 'CustomerAccountList', operations: [new Get(
    uriTemplate: '/admin/customers',
    defaults: ['_action' => 'customers.read'],
    stateless: false,
    openapi: new Operation(parameters: [
        new Parameter('page', 'query', schema: ['type' => 'integer', 'minimum' => 1, 'maximum' => 999999, 'default' => 1]),
        new Parameter('size', 'query', schema: ['type' => 'integer', 'enum' => AdminListWindow::SIZES, 'default' => 25]),
        new Parameter('q', 'query', schema: ['type' => 'string', 'maxLength' => CustomerDirectory::SEARCH_MAX]),
        new Parameter('locale', 'query', schema: ['type' => 'string', 'enum' => ['', 'en', 'de', 'pl', 'fr', 'es', 'nl', 'it']]),
        new Parameter('status', 'query', schema: ['type' => 'string', 'enum' => ['', 'active', 'pending', 'deactivated', 'trash']]),
        new Parameter('sort', 'query', schema: ['type' => 'string', 'enum' => ['created', 'name', 'email', 'state', 'lastLogin']]),
        new Parameter('direction', 'query', schema: ['type' => 'string', 'enum' => ['asc', 'desc'], 'default' => 'asc']),
    ]),
    normalizationContext: ['skip_null_values' => false, 'ignored_attributes' => ['customerNumber']],
    provider: CustomerAccountProvider::class,
    extraProperties: [Availability::KEY => [ModuleRegistry::CUSTOMER_ACCOUNT, false]],
)])]
final readonly class CustomerAccountList
{
    /**
     * @param list<CustomerAccount> $items
     * @param array<string, int>    $counts
     */
    public function __construct(
        #[ApiProperty(openapiContext: ['type' => 'array', 'items' => ['$ref' => '#/components/schemas/CustomerAccount']])]
        public array $items,
        public int $total,
        public int $page,
        public int $pages,
        public int $size,
        public array $counts,
    ) {
    }
}
