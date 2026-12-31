<?php

declare(strict_types=1);

namespace App\Tests\Integration\Shared;

use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\ModuleSettings;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\MutableClock;
use Doctrine\DBAL\Connection;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;

final class ModuleSettingsClockTest extends KernelTestCase
{
    public function testSeedingAndReadingPreferencesLeaveTheApplicationClockUninitialized(): void
    {
        self::bootKernel();
        $container = self::getContainer();
        $container->get(SettingsSeeder::class)->seed();
        $container->get(ModuleSettings::class)->read('contact');

        $db = $container->get(Connection::class);
        self::assertSame(['2031-03-04 10:00:00'], $db->fetchFirstColumn('SELECT DISTINCT updated_at FROM module_settings'));

        $clock = new MutableClock();
        $container->set(Clock::class, $clock);
        self::assertSame($clock, $container->get(Clock::class));
    }

    public function testInsertAndUpdateUseTheApplicationClock(): void
    {
        $container = self::getContainer();
        $store = $container->get(ModuleSettings::class);
        $clock = new MutableClock('2032-01-02 03:04:05');
        $container->set(Clock::class, $clock);
        $db = $container->get(Connection::class);
        $sql = "SELECT updated_at FROM module_settings WHERE module = 'blog' AND setting_key = 'view'";

        $store->save('blog', ['view' => 'list']);
        self::assertSame('2032-01-02 03:04:05', $db->fetchOne($sql));
        $clock->advance(10);
        $store->save('blog', ['view' => 'grid']);
        self::assertSame('2032-01-02 03:04:15', $db->fetchOne($sql));
    }
}
