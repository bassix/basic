<?php

declare(strict_types=1);

namespace App\Core\Site\Presentation\Api;

use ApiPlatform\OpenApi\Factory\OpenApiFactoryInterface;
use ApiPlatform\OpenApi\OpenApi;
use App\Core\Shared\Module\ModuleRegistry;
use Symfony\Component\DependencyInjection\Attribute\AsDecorator;

#[AsDecorator('api_platform.openapi.factory')]
final readonly class SiteOpenApiFactory implements OpenApiFactoryInterface
{
    public function __construct(private OpenApiFactoryInterface $inner)
    {
    }

    public function __invoke(array $context = []): OpenApi
    {
        $api = ($this->inner)($context);
        $schema = $api->getComponents()->getSchemas()['Site'] ?? null;

        if ($schema instanceof \ArrayObject && isset($schema['properties']['modules']['items'])) {
            $schema['properties']['modules']['items']['enum'] = ModuleRegistry::publicIds();
        }

        return $api;
    }
}
