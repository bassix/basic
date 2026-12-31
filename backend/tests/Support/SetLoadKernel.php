<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Kernel;
use Doctrine\DBAL\Logging\Middleware;
use Symfony\Component\Config\Loader\LoaderInterface;
use Symfony\Component\DependencyInjection\ContainerBuilder;
use Symfony\Component\DependencyInjection\Reference;

/** One connection and fixture set per loader test; database failures occur inside real transaction boundaries. */
final class SetLoadKernel extends Kernel
{
    public function __construct(string $environment, bool $debug, private readonly string $model)
    {
        parent::__construct($environment, $debug);
    }

    public function getCacheDir(): string
    {
        return $this->getProjectDir() . '/var/cache/' . $this->environment . '_set_load_' . $this->model;
    }

    public function getBuildDir(): string
    {
        return $this->getCacheDir();
    }

    public function registerContainerConfiguration(LoaderInterface $loader): void
    {
        parent::registerContainerConfiguration($loader);
        $loader->load(function (ContainerBuilder $container): void {
            $container->setParameter('app.content_model', $this->model);
            $container->register('set_load_failure', Middleware::class)
                ->setArguments([new Reference(SetLoadFailure::class)])
                ->addTag('doctrine.middleware');
        });
    }
}
