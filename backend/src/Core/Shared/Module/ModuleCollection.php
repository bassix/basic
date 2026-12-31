<?php

declare(strict_types=1);

namespace App\Core\Shared\Module;

use Symfony\Component\Config\FileLocator;
use Symfony\Component\DependencyInjection\Attribute\AutowireIterator;
use Symfony\Component\DependencyInjection\ContainerBuilder;
use Symfony\Component\DependencyInjection\Definition;
use Symfony\Component\DependencyInjection\Loader\PhpFileLoader;

final readonly class ModuleCollection
{
    /** @param iterable<ModuleProvider> $providers */
    public function __construct(
        #[AutowireIterator(ModuleProvider::class)]
        private iterable $providers,
    ) {
    }

    /** The installation manifest and deployment checks need the same services before the kernel can boot. */
    public static function standalone(): self
    {
        $container = new ContainerBuilder();
        $loader = new PhpFileLoader($container, new FileLocator(\dirname(__DIR__, 2)));
        $loader->registerClasses(new Definition()->setAutoconfigured(true), 'App\\Core\\', '*/Module/{ModuleDefinition,ModuleProvider}.php');
        $container->register(self::class)->setAutowired(true)->setPublic(true);
        $container->compile();
        $collection = $container->get(self::class);
        \assert($collection instanceof self);

        return $collection;
    }

    /** @return array<string, StarterModule> */
    public function all(): array
    {
        $modules = [];

        foreach ($this->providers as $provider) {
            $module = $provider->module();

            if ('' === $module->id || isset($modules[$module->id])) {
                throw new \LogicException("Missing or duplicate module id: $module->id.");
            }
            $modules[$module->id] = $module;
        }
        uasort($modules, static fn (StarterModule $a, StarterModule $b): int => $a->position <=> $b->position);

        return $modules;
    }
}
