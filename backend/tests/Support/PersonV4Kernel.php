<?php

declare(strict_types=1);

namespace App\Tests\Support;

use Doctrine\DBAL\Logging\Middleware;
use Symfony\Component\Config\Loader\LoaderInterface;
use Symfony\Component\DependencyInjection\ContainerBuilder;
use Symfony\Component\DependencyInjection\Reference;

/** The person model on the content model v4 with Comments available; its own cache directory. */
final class PersonV4Kernel extends ProbeKernel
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
        return parent::getCacheDir() . '_v4';
    }

    #[\Override]
    public function registerContainerConfiguration(LoaderInterface $loader): void
    {
        parent::registerContainerConfiguration($loader);
        $loader->load(static function (ContainerBuilder $container): void {
            $container->register(ContentQueryCounter::class)->setFactory([new Reference('kernel'), 'queryCounter']);
            $container->register('related_query_middleware', Middleware::class)
                ->setArguments([new Reference(ContentQueryCounter::class)])
                ->addTag('doctrine.middleware');
            $container->setParameter('app.content_model', 'v4');
            $modules = $container->getParameter('app.modules');
            $modules['comments']['available'] = true;
            $container->setParameter('app.modules', $modules);
        });
    }

    #[\Override]
    protected function personModel(): bool
    {
        return true;
    }
}
