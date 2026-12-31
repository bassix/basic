<?php

declare(strict_types=1);

namespace App\Core\Site\Presentation\Api;

use ApiPlatform\Metadata\HttpOperation;
use ApiPlatform\Metadata\Operations;
use ApiPlatform\Metadata\Resource\Factory\ResourceMetadataCollectionFactoryInterface;
use ApiPlatform\Metadata\Resource\ResourceMetadataCollection;
use App\Core\Site\Presentation\Api\Resource\NavigationAdmin;
use App\Core\Site\Presentation\Api\Resource\NavigationRootCatalog;
use App\Core\Site\Presentation\Api\Resource\PagesAdmin;
use Symfony\Component\DependencyInjection\Attribute\AsDecorator;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\DependencyInjection\Attribute\AutowireDecorated;

/** Compile one owner for each endpoint; switching v3 off never leaves a second Structure API behind. */
#[AsDecorator('api_platform.metadata.resource.metadata_collection_factory', priority: -50)]
final readonly class StructureMetadata implements ResourceMetadataCollectionFactoryInterface
{
    public function __construct(#[AutowireDecorated] private ResourceMetadataCollectionFactoryInterface $inner, #[Autowire('%app.content_model%')] private string $model)
    {
    }

    public function create(string $resourceClass): ResourceMetadataCollection
    {
        $collection = new ResourceMetadataCollection($resourceClass, iterator_to_array($this->inner->create($resourceClass)));

        if ('v4' !== $this->model) {
            return $collection;
        }

        if (NavigationAdmin::class === $resourceClass) {
            return new ResourceMetadataCollection($resourceClass, []);
        }

        foreach ($collection as $index => $resource) {
            $operations = [];

            foreach ($resource->getOperations() ?? [] as $name => $operation) {
                if (!$operation instanceof HttpOperation) {
                    $operations[$name] = $operation;

                    continue;
                }
                $path = $operation->getUriTemplate() ?? '';
                $defaults = $operation->getDefaults() ?? [];

                if (\in_array($resourceClass, [PagesAdmin::class, NavigationRootCatalog::class], true)) {
                    $path = str_replace(['/admin/pages', '/admin/navigation/roots'], ['/admin/structure', '/admin/structure/roots'], $path);
                    $name = str_starts_with($name, 'structure_') ? $name : 'structure_' . $name;
                    $operation = $operation->withName($name);
                    $defaults['_action'] = 'GET' === $operation->getMethod() && !str_ends_with($path, '/removal') ? 'structure.read' : 'structure.write';
                } elseif ('/admin/block-types' === $path) {
                    $defaults['_action'] = 'content.read';
                }
                $operations[$name] = $operation->withUriTemplate($path)->withDefaults($defaults);
            }
            $collection[$index] = $resource->withOperations(new Operations($operations));
        }

        return $collection;
    }
}
