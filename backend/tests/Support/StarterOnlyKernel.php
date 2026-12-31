<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Kernel;
use Symfony\Component\Config\Loader\LoaderInterface;
use Symfony\Component\DependencyInjection\Compiler\CompilerPassInterface;
use Symfony\Component\DependencyInjection\Compiler\PassConfig;
use Symfony\Component\DependencyInjection\ContainerBuilder;

/**
 * The application kernel without the contact form extensions of a build-out (`App\Project\*`): starter tests that enable the
 * starter's own test extension must not see the fields a build-out registers as well (#1129). Without a build-out it equals
 * the plain kernel.
 */
final class StarterOnlyKernel extends Kernel
{
    #[\Override]
    public function boot(): void
    {
        if (!$this->booted) {
            TestKernelCache::refresh($this->getProjectDir(), $this->getCacheDir());
        }

        parent::boot();
    }

    #[\Override]
    public function getCacheDir(): string
    {
        return $this->getProjectDir() . '/var/cache/' . $this->environment . '_starter';
    }

    #[\Override]
    public function getBuildDir(): string
    {
        return $this->getCacheDir();
    }

    #[\Override]
    public function registerContainerConfiguration(LoaderInterface $loader): void
    {
        parent::registerContainerConfiguration($loader);

        $loader->load(static function (ContainerBuilder $container): void {
            $container->addCompilerPass(new class() implements CompilerPassInterface {
                public function process(ContainerBuilder $container): void
                {
                    foreach ($container->findTaggedServiceIds('app.contact_form_extension') as $id => $_) {
                        $definition = $container->getDefinition($id);

                        if (str_starts_with((string) $definition->getClass(), 'App\\Project\\')) {
                            $definition->clearTag('app.contact_form_extension');
                        }
                    }
                }
            }, PassConfig::TYPE_BEFORE_OPTIMIZATION);
        });
    }
}
