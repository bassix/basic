<?php

declare(strict_types=1);

namespace App\Tests\Support;

use Doctrine\DBAL\Logging\Middleware;
use Symfony\Component\Config\Loader\LoaderInterface;
use Symfony\Component\DependencyInjection\ContainerBuilder;
use Symfony\Component\DependencyInjection\Reference;

/** The person model with a log of every SQL statement, for tests about what a request reads and how much it does. */
final class PersonQueryKernel extends ProbeKernel
{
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

    #[\Override]
    public function getCacheDir(): string
    {
        return parent::getCacheDir() . '_sql';
    }

    #[\Override]
    public function registerContainerConfiguration(LoaderInterface $loader): void
    {
        parent::registerContainerConfiguration($loader);
        $loader->load(static function (ContainerBuilder $container): void {
            $container->register(ContentQueryCounter::class)->setFactory([new Reference('kernel'), 'queryCounter']);
            $container->register('person_query_middleware', Middleware::class)
                ->setArguments([new Reference(ContentQueryCounter::class)])
                ->addTag('doctrine.middleware');
        });
    }

    #[\Override]
    protected function personModel(): bool
    {
        return true;
    }
}
