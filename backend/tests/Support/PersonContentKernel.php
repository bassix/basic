<?php

declare(strict_types=1);

namespace App\Tests\Support;

use Symfony\Component\Config\Loader\LoaderInterface;
use Symfony\Component\DependencyInjection\ContainerBuilder;

/** The person kernel with the content model v4, whose posts carry the comments. */
final class PersonContentKernel extends PersonKernel
{
    #[\Override]
    public function getCacheDir(): string
    {
        return parent::getCacheDir() . '_content_v4';
    }

    #[\Override]
    public function registerContainerConfiguration(LoaderInterface $loader): void
    {
        parent::registerContainerConfiguration($loader);
        $loader->load(static function (ContainerBuilder $container): void {
            $container->setParameter('app.content_model', 'v4');
        });
    }
}
