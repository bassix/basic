<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Kernel;
use Doctrine\DBAL\Logging\Middleware;
use Symfony\Component\Config\Loader\LoaderInterface;
use Symfony\Component\DependencyInjection\ContainerBuilder;
use Symfony\Component\DependencyInjection\Reference;

/** A separate compiled container that counts the statements of a request, with the content model of the legacy suites (v3). */
class QueryCountKernel extends Kernel
{
    protected const string CONTENT_MODEL = 'v3';
    private readonly ContentQueryCounter $counter;

    public function __construct(string $environment, bool $debug)
    {
        parent::__construct($environment, $debug);
        $this->counter = new ContentQueryCounter();
    }

    public function queryCounter(): ContentQueryCounter
    {
        return $this->counter;
    }
    public function getCacheDir(): string
    {
        return $this->getProjectDir() . '/var/cache/' . $this->environment . '_content_' . static::CONTENT_MODEL;
    }

    public function getBuildDir(): string
    {
        return $this->getCacheDir();
    }

    public function registerContainerConfiguration(LoaderInterface $loader): void
    {
        parent::registerContainerConfiguration($loader);
        $loader->load(static function (ContainerBuilder $container): void {
            $container->setParameter('app.content_model', static::CONTENT_MODEL);
            $container->register(ContentQueryCounter::class)->setFactory([new Reference('kernel'), 'queryCounter']);
            $container->register('content_query_count_middleware', Middleware::class)
                ->setArguments([new Reference(ContentQueryCounter::class)])
                ->addTag('doctrine.middleware');
        });
    }
}
