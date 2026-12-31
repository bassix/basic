<?php

declare(strict_types=1);

namespace App\Core\Identity\Presentation\Api;

use ApiPlatform\OpenApi\Factory\OpenApiFactoryInterface;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\RequestBody;
use ApiPlatform\OpenApi\Model\Response;
use ApiPlatform\OpenApi\OpenApi;
use App\Core\Identity\Application\CustomerActions;
use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Module\ModuleRegistry;
use Symfony\Component\DependencyInjection\Attribute\AsDecorator;

/** Raw-body mutations document their input independently of the private read projection. */
#[AsDecorator(decorates: 'api_platform.openapi.factory')]
final readonly class CustomerOpenApiFactory implements OpenApiFactoryInterface
{
    public function __construct(private OpenApiFactoryInterface $inner, private ModuleGate $modules)
    {
    }

    public function __invoke(array $context = []): OpenApi
    {
        $api = ($this->inner)($context);

        // With the customer area available Customers serves and documents these paths (plan 31, R-31-106).
        foreach ($api->getPaths()->getPaths() as $path => $item) {
            if (!str_starts_with($path, '/api/admin/legacy-customers') && ($this->modules->isAvailable(ModuleRegistry::CUSTOMER_ACCOUNT) || !str_starts_with($path, '/api/admin/customers'))) {
                continue;
            }

            foreach (['Post', 'Patch', 'Delete'] as $method) {
                $operation = match ($method) {
                    'Post'   => $item->getPost(),
                    'Patch'  => $item->getPatch(),
                    'Delete' => $item->getDelete(),
                };

                if (!$operation instanceof Operation) {
                    continue;
                }
                $action = match ($method) {
                    'Patch'  => 'edit',
                    'Delete' => 'delete',
                    default  => basename($path),
                };
                $bulk = str_contains($path, '/bulk/');
                $schema = $this->input($action, $bulk);
                $body = new RequestBody(content: new \ArrayObject(['application/json' => ['schema' => $schema]]), required: true);
                $responses = $operation->getResponses() ?? [];
                $responses += [
                    '401' => new Response('Authentication required.'),
                    '403' => new Response('Missing permission, foreign origin or password_confirmation_required.'),
                    '404' => new Response('No customer, or module off for a feature mutation.'),
                    '409' => new Response('version_conflict, own_account, last_admin, staff_access, state_conflict or account_exists.'),
                    '422' => new Response('Invalid members, version or fields; registration_closed refuses invitations with 409.'),
                    '429' => new Response('Outgoing mail admission exhausted; Retry-After.'),
                    '503' => new Response('Store or ledger unavailable; no successful erasure reported.'),
                ];

                if ($bulk) {
                    $responses['200'] = new Response('One result per requested row, in request order.', content: new \ArrayObject([
                        'application/json' => ['schema' => [
                            'type'       => 'object',
                            'required'   => ['results'],
                            'properties' => ['results' => ['type' => 'array', 'items' => [
                                'type'       => 'object',
                                'required'   => ['id', 'status'],
                                'properties' => [
                                    'id'     => ['type' => 'string', 'format' => 'uuid'],
                                    'status' => ['type' => 'string', 'enum' => ['ok', 'failed']],
                                    'code'   => ['type' => 'string'],
                                ],
                            ]]],
                        ]],
                    ]));
                }
                $operation = $operation->withRequestBody($body)->withResponses($responses);
                $item = match ($method) {
                    'Post'   => $item->withPost($operation),
                    'Patch'  => $item->withPatch($operation),
                    'Delete' => $item->withDelete($operation),
                };
            }
            $api->getPaths()->addPath($path, $item);
        }

        return $api;
    }

    /** @return array<string, mixed> */
    private function input(string $action, bool $bulk): array
    {
        $version = ['type' => 'integer', 'minimum' => 1];
        $properties = ['version' => $version];
        $required = ['version'];

        if ($bulk) {
            $properties = ['items' => [
                'type'  => 'array', 'minItems' => 1, 'maxItems' => CustomerActions::BULK_LIMIT,
                'items' => [
                    'type'       => 'object', 'required' => ['id', 'version'], 'additionalProperties' => false,
                    'properties' => ['id' => ['type' => 'string', 'format' => 'uuid'], 'version' => $version],
                ],
            ]];
            $required = ['items'];
        } elseif (in_array($action, ['edit', 'invitations'], true)) {
            $properties = 'invitations' === $action ? ['email' => ['type' => 'string', 'maxLength' => 254]] : $properties;
            $properties += [
                'displayName' => ['type' => ['string', 'null'], 'maxLength' => CustomerActions::NAME_MAX],
                'locale'      => ['type' => 'string', 'enum' => CustomerActions::LOCALES],
            ];
            $required = 'invitations' === $action ? ['email'] : ['version', 'displayName', 'locale'];
        }

        if ('number' === $action) {
            $properties['customerNumber'] = ['type' => 'string', 'pattern' => '^[a-zA-Z0-9-]{1,20}$'];
            $required[] = 'customerNumber';
        }

        if ('reactivate' === $action) {
            $properties['notify'] = ['type' => 'boolean', 'default' => false];
        }

        return ['type' => 'object', 'required' => $required, 'additionalProperties' => false, 'properties' => $properties];
    }
}
