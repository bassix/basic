<?php

declare(strict_types=1);

namespace App\Core\Content\Presentation\Api;

use ApiPlatform\Metadata\Resource\Factory\ResourceMetadataCollectionFactoryInterface;
use ApiPlatform\Metadata\Resource\ResourceMetadataCollection;
use App\Core\Content\Application\ContentModel;
use Symfony\Component\DependencyInjection\Attribute\AsDecorator;
use Symfony\Component\DependencyInjection\Attribute\AutowireDecorated;

#[AsDecorator('api_platform.metadata.resource.metadata_collection_factory', priority: -60)]
final readonly class EditorMetadata implements ResourceMetadataCollectionFactoryInterface
{
    public function __construct(#[AutowireDecorated] private ResourceMetadataCollectionFactoryInterface $inner, private ContentModel $model)
    {
    }
    public function create(string $resourceClass): ResourceMetadataCollection
    {
        return 'v4' !== $this->model->value && str_starts_with($resourceClass, __NAMESPACE__ . '\\Resource\\Editor')
            ? new ResourceMetadataCollection($resourceClass, []) : $this->inner->create($resourceClass);
    }
}
