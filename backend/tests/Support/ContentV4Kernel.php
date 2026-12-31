<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Core\Identity\Presentation\Security\ActionVoter;
use Doctrine\DBAL\Logging\Middleware;
use Symfony\Component\Config\Loader\LoaderInterface;
use Symfony\Component\DependencyInjection\ContainerBuilder;
use Symfony\Component\DependencyInjection\Reference;

/** A separate compiled container: the legacy suites always retain app.content_model=v3. */
final class ContentV4Kernel extends QueryCountKernel
{
    protected const string CONTENT_MODEL = 'v4';

    public ?string $deniedPage = null;

    public function registerContainerConfiguration(LoaderInterface $loader): void
    {
        parent::registerContainerConfiguration($loader);
        $loader->load(static function (ContainerBuilder $container): void {
            $container->register(PageReadVoter::class)
                ->setDecoratedService(ActionVoter::class)
                ->setArguments([new Reference(PageReadVoter::class . '.inner'), new Reference('kernel')]);
            $container->register('page_copy_failure', Middleware::class)
                ->setArguments([new Reference(SetLoadFailure::class)])
                ->addTag('doctrine.middleware');
        });
    }
}
