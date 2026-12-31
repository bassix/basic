<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Core\Mail\Application\MailRoutePolicy;
use App\Core\Mail\Infrastructure\Crypto\SodiumMailCredentialVault;
use App\Kernel;
use Symfony\Component\Config\Loader\LoaderInterface;
use Symfony\Component\DependencyInjection\ContainerBuilder;

/** The production seed wiring with the test database and no credential key. */
final class SeedWithoutKeyKernel extends Kernel
{
    #[\Override]
    public function getCacheDir(): string
    {
        return parent::getCacheDir() . '_seed_without_key';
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
            $container->getDefinition(SodiumMailCredentialVault::class)
                ->setArgument('$secretsKey', null)
                ->setArgument('$environment', 'prod');
            $container->getDefinition(MailRoutePolicy::class)
                ->setArgument('$env', ['DOCKER_MODE' => 'prod']);
            $container->setParameter('app.mail_seed_sink_dsn', 'smtp://mailer:1025');
        });
    }
}
