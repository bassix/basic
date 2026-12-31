<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Core\Customers\Application\AddressStore;
use App\Core\Customers\Infrastructure\Persistence\AddressBooks;
use App\Kernel;
use Symfony\Component\Config\Loader\LoaderInterface;
use Symfony\Component\DependencyInjection\ContainerBuilder;

final class WithoutAccountRecordsKernel extends Kernel
{
    #[\Override]
    public function getCacheDir(): string
    {
        return parent::getCacheDir() . '_without_account_records';
    }

    #[\Override]
    public function registerContainerConfiguration(LoaderInterface $loader): void
    {
        parent::registerContainerConfiguration($loader);

        $loader->load(static function (ContainerBuilder $container): void {
            $container->removeDefinition(AddressBooks::class);
            // The address endpoints still compile but Identity must never request their store.
            $container->register(AddressStore::class)->setSynthetic(true)->setPublic(true);
        });
    }
}
