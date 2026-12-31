<?php

declare(strict_types=1);

namespace App\Core\Shared\Presentation\Api;

use ApiPlatform\Metadata\Operations;
use ApiPlatform\Metadata\Resource\Factory\ResourceMetadataCollectionFactoryInterface;
use ApiPlatform\Metadata\Resource\ResourceMetadataCollection;
use App\Core\Shared\Module\Availability;
use Symfony\Component\DependencyInjection\Attribute\AsDecorator;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\DependencyInjection\Attribute\AutowireDecorated;

/**
 * Compiles one owner for each endpoint that depends on the availability of a module (`Availability`). Availability is
 * an installation choice, so the result is fixed for a built container; a resource that loses every operation disappears.
 */
#[AsDecorator('api_platform.metadata.resource.metadata_collection_factory', priority: -60)]
final readonly class AvailableOperations implements ResourceMetadataCollectionFactoryInterface
{
    /** @param array<string, array{available: bool}> $modules */
    public function __construct(
        #[AutowireDecorated]
        private ResourceMetadataCollectionFactoryInterface $inner,
        #[Autowire('%app.modules%')]
        private array $modules,
    ) {
    }

    public function create(string $resourceClass): ResourceMetadataCollection
    {
        $inner = $this->inner->create($resourceClass);
        $resources = [];
        $dropped = false;

        foreach ($inner as $resource) {
            $declared = $resource->getOperations();
            $operations = [];

            $extended = false;

            foreach ($declared ?? [] as $name => $operation) {
                if ($this->serves($operation->getExtraProperties()[Availability::KEY] ?? null)) {
                    $operations[$name] = $operation;
                }
                $prefix = $operation->getExtraProperties()[Availability::PREFIX] ?? null;

                if (\is_string($prefix)) {
                    $uri = $operation->getUriTemplate() ?? '';
                    $path = preg_replace('~^/admin/[^/]+~', $prefix, $uri) ?? throw new \LogicException();
                    $alias = str_replace($uri, $path, $name);
                    $independent = $operation->withName($alias)->withUriTemplate($path);
                    $context = $operation->getExtraProperties()[Availability::CONTEXT] ?? null;
                    $operations[$alias] = \is_array($context) ? $independent->withNormalizationContext($context) : $independent;
                    $extended = true;
                }
            }

            if (!$declared instanceof Operations || (!$extended && \count($operations) === \count($declared))) {
                $resources[] = $resource;

                continue;
            }
            $dropped = true;

            if ([] !== $operations) {
                $resources[] = $resource->withOperations(new Operations($operations));
            }
        }

        // The collection of the inner factory stays the one object it is while every operation is served.
        return $dropped ? new ResourceMetadataCollection($resourceClass, $resources) : $inner;
    }

    private function serves(mixed $condition): bool
    {
        if (null === $condition) {
            return true;
        }

        if (!\is_array($condition) || 2 !== \count($condition) || !array_is_list($condition) || !\is_string($condition[0]) || !\is_bool($condition[1])) {
            throw new \LogicException('An operation names its availability as [module id, bool].');
        }
        $module = $this->modules[$condition[0]] ?? throw new \LogicException('An operation depends on an unknown module: ' . $condition[0]);

        return $condition[1] === $module['available'];
    }
}
