<?php

declare(strict_types=1);

namespace App\Core\Customers\Presentation\Api\Person;

use ApiPlatform\OpenApi\Factory\OpenApiFactoryInterface;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\RequestBody;
use ApiPlatform\OpenApi\Model\Response;
use ApiPlatform\OpenApi\OpenApi;
use App\Core\Customers\Application\Person\ManagePeople;
use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Module\ModuleRegistry;
use Symfony\Component\DependencyInjection\Attribute\AsDecorator;

/**
 * The refusals of the staff writes on customers of the person model, and the bulk envelope, which no resource class
 * describes.
 */
#[AsDecorator(decorates: 'api_platform.openapi.factory')]
final readonly class PersonOpenApiFactory implements OpenApiFactoryInterface
{
    public function __construct(private OpenApiFactoryInterface $inner, private ModuleGate $modules)
    {
    }

    public function __invoke(array $context = []): OpenApi
    {
        $api = ($this->inner)($context);

        foreach ($api->getPaths()->getPaths() as $path => $item) {
            if (!str_starts_with($path, '/api/admin/customer-records') && (!$this->modules->isAvailable(ModuleRegistry::CUSTOMER_ACCOUNT) || !str_starts_with($path, '/api/admin/customers'))) {
                continue;
            }
            // The other bulk routes belong to the customer area, which describes them itself.
            $bulk = 1 === preg_match('~/bulk/(?:trash|restore|delete)$~D', $path);

            if ($item->getPost() instanceof Operation) {
                $item = $item->withPost($this->documented($item->getPost(), $bulk));
            }

            if ($item->getPatch() instanceof Operation) {
                $item = $item->withPatch($this->documented($item->getPatch(), false));
            }

            if ($item->getDelete() instanceof Operation) {
                $item = $item->withDelete($this->documented($item->getDelete(), false));
            }
            $api->getPaths()->addPath($path, $item);
        }

        return $api;
    }

    private function documented(Operation $operation, bool $bulk): Operation
    {
        $responses = ($operation->getResponses() ?? []) + [
            '401' => new Response('Authentication required.'),
            '403' => new Response('Missing permission, foreign origin or password_confirmation_required.'),
            '404' => new Response('No customer, a customer in the trash for a change, or Customers off for a feature mutation.'),
            '409' => new Response('version_conflict with currentVersion, state_conflict, or customer_exists with customerId.'),
            '413' => new Response('The body exceeds its limit; nothing is read.'),
            '422' => new Response('invalid_request for an unknown or server-managed member; validation with violations for a refused value.'),
            '503' => new Response('Store or erasure ledger unavailable; nothing was erased.'),
        ];

        if (!$bulk) {
            return $operation->withResponses($responses);
        }
        $version = ['type' => 'integer', 'minimum' => 1];
        $row = ['type' => 'object', 'required' => ['id', 'version'], 'additionalProperties' => false, 'properties' => ['id' => ['type' => 'string', 'format' => 'uuid'], 'version' => $version]];
        $input = ['type' => 'object', 'required' => ['items'], 'additionalProperties' => false, 'properties' => ['items' => ['type' => 'array', 'minItems' => 1, 'maxItems' => ManagePeople::BULK_LIMIT, 'items' => $row]]];
        $result = ['type' => 'object', 'required' => ['id', 'status'], 'properties' => ['id' => ['type' => 'string', 'format' => 'uuid'], 'status' => ['type' => 'string', 'enum' => ['ok', 'failed']], 'code' => ['type' => 'string']]];
        $responses['200'] = new Response('One result per requested row, in request order.', content: new \ArrayObject([
            'application/json' => ['schema' => ['type' => 'object', 'required' => ['results'], 'properties' => ['results' => ['type' => 'array', 'items' => $result]]]],
        ]));

        return $operation
            ->withRequestBody(new RequestBody(content: new \ArrayObject(['application/json' => ['schema' => $input]]), required: true))
            ->withResponses($responses);
    }
}
