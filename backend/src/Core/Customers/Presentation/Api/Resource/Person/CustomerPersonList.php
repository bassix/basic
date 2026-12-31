<?php

declare(strict_types=1);

namespace App\Core\Customers\Presentation\Api\Resource\Person;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Parameter;
use App\Core\Customers\Application\Person\PersonDirectory;
use App\Core\Customers\Application\Person\PersonInput;
use App\Core\Customers\Presentation\Api\Person\PersonProvider;
use App\Core\Shared\Application\AdminListWindow;
use App\Core\Shared\Module\Availability;

/** The bounded customer list of the person model; the counts hold within the current search and language. */
#[ApiResource(shortName: 'CustomerPersonList', operations: [new Get(
    uriTemplate: '/admin/customers',
    defaults: ['_action' => 'customers.read'],
    stateless: false,
    openapi: new Operation(parameters: [
        new Parameter('page', 'query', schema: ['type' => 'integer', 'minimum' => 1, 'maximum' => 999999, 'default' => 1]),
        new Parameter('size', 'query', schema: ['type' => 'integer', 'enum' => AdminListWindow::SIZES, 'default' => 25]),
        new Parameter('q', 'query', schema: ['type' => 'string', 'maxLength' => PersonDirectory::SEARCH_MAX]),
        new Parameter('locale', 'query', schema: ['type' => 'string', 'enum' => ['', ...PersonInput::LOCALES]]),
        new Parameter('kind', 'query', description: 'Empty: private customers and companies.', schema: ['type' => 'string', 'enum' => PersonDirectory::KINDS]),
        new Parameter('status', 'query', description: 'Empty: every customer outside the trash; `guest`: without an account; `account`: with an account; `trash`.', schema: ['type' => 'string', 'enum' => PersonDirectory::VIEWS]),
        new Parameter('sort', 'query', schema: ['type' => 'string', 'enum' => PersonDirectory::SORTS, 'default' => 'created']),
        new Parameter('direction', 'query', schema: ['type' => 'string', 'enum' => ['asc', 'desc'], 'default' => 'asc']),
    ]),
    normalizationContext: ['skip_null_values' => false, 'ignored_attributes' => ['owner', 'actions', 'customerArea', 'customerNumber']],
    provider: PersonProvider::class,
    extraProperties: CustomerPerson::PERSON_MODEL + [Availability::CONTEXT => ['skip_null_values' => false]],
)])]
final readonly class CustomerPersonList
{
    public string $model;

    /**
     * @param list<CustomerPerson|array<string,mixed>> $items
     * @param array<string, int>                       $counts
     */
    public function __construct(
        #[ApiProperty(openapiContext: ['type' => 'array', 'items' => ['allOf' => [
            ['$ref' => '#/components/schemas/CustomerPerson'],
            ['type' => 'object', 'description' => 'The combined directory also identifies the owner and available lifecycle actions.', 'properties' => [
                'matchedPerson'    => ['type' => 'string'],
                'directoryContact' => ['type' => 'string'],
                'accountHolder'    => CustomerPerson::MAIN_PERSON,
                'owner'            => ['type' => 'string', 'enum' => ['record', 'legacy']],
                'actions'          => ['type' => 'array', 'items' => ['type' => 'string', 'enum' => ['trash', 'restore', 'delete']]],
            ]],
        ]]])]
        public array $items,
        public int $total,
        public int $page,
        public int $pages,
        public int $size,
        public array $counts,
        public bool $customerAccountPages,
        public bool $customerArea,
    ) {
        $this->model = 'person';
    }
}
