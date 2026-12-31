<?php

declare(strict_types=1);

namespace App\Project\Services;

use ApiPlatform\OpenApi\Factory\OpenApiFactoryInterface;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\PathItem;
use ApiPlatform\OpenApi\Model\Response;
use ApiPlatform\OpenApi\OpenApi;
use Symfony\Component\DependencyInjection\Attribute\AsDecorator;

/**
 * A plain controller is unknown to API Platform, so the module documents its operation itself. The build-out's export
 * `docs/project/api/openapi.json` and its permission matrix must name the same operations (`PermissionMatrixTest`).
 */
#[AsDecorator(decorates: 'api_platform.openapi.factory')]
final readonly class ServicesOpenApiFactory implements OpenApiFactoryInterface
{
    public function __construct(private OpenApiFactoryInterface $inner)
    {
    }

    public function __invoke(array $context = []): OpenApi
    {
        $api = ($this->inner)($context);
        $api->getPaths()->addPath('/api/admin/project/services', new PathItem(get: new Operation(
            operationId: 'project_services_list',
            tags: ['Project: Services'],
            responses: [
                '200' => new Response('The services (name, area, purpose, status, place, address, documentation, nextStep).'),
                '401' => new Response('Authentication required.'),
                '403' => new Response('The action project.services.read is required.'),
                '404' => new Response('The module is off.'),
            ],
            summary: 'Lists the services of the build-out; requires project.services.read.',
        )));

        return $api;
    }
}
