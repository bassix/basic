<?php

declare(strict_types=1);

namespace App\Tests\Integration\Shared;

use App\Core\Shared\Application\ModuleSettings;
use App\Core\Shared\Application\Rejected;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use Doctrine\DBAL\Connection;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;

final class DoctrineModuleSettingsTest extends KernelTestCase
{
    public function testIndividualAndBulkReadsShareASnapshotUntilRefreshOrSave(): void
    {
        $container = self::getContainer();
        $store = $container->get(ModuleSettings::class);
        $db = $container->get(Connection::class);
        $store->save('blog', ['view' => 'list']);
        $store->read('contact');
        $db->delete('module_settings', ['module' => 'blog']);

        self::assertSame('list', $store->all()['blog']['view']);
        self::assertSame('list', $store->read('blog')['view']);
        self::assertSame('grid', $store->all(true)['blog']['view']);
        $store->save('blog', ['view' => 'list']);
        self::assertSame('list', $store->read('blog')['view']);
    }

    public function testStoreRejectsValuesOutsideTheSchema(): void
    {
        $store = self::getContainer()->get(ModuleSettings::class);
        $this->expectException(Rejected::class);
        $store->save('contact', ['retentionDays' => 0]);
    }

    public function testFirstSiteSeedPreservesAnExistingPreference(): void
    {
        $container = self::getContainer();
        $store = $container->get(ModuleSettings::class);
        $store->save('blog', ['view' => 'list']);
        $container->get(SettingsSeeder::class)->seed();
        self::assertSame('list', $store->read('blog')['view']);
    }
}
