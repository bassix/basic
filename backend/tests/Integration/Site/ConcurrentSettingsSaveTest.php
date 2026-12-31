<?php

declare(strict_types=1);

namespace App\Tests\Integration\Site;

use App\Core\Shared\Application\Rejected;
use App\Core\Site\Application\AdministerSettings;
use App\Core\Site\Application\LegalContent;
use App\Core\Site\Application\SettingsAreas;
use App\Core\Site\Application\SiteRepository;
use App\Core\Site\Domain\Settings;
use App\Core\Site\Infrastructure\Persistence\DoctrineSiteRepository;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use Doctrine\ORM\EntityManager;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Lock\SharedLockInterface;
use Symfony\Component\Lock\Store\InMemoryStore;

#[Group('critical')]
final class ConcurrentSettingsSaveTest extends KernelTestCase
{
    #[DataProvider('transitions')]
    public function testTheWaitingSaveChecksTheWinningSaveInsteadOfItsManagedSnapshot(
        bool $enabled,
        bool $respectPrivacySignals,
        string $confirmation,
    ): void {
        $container = self::getContainer();
        $container->get(SettingsSeeder::class)->seed();
        $em = $container->get(EntityManagerInterface::class);
        $site = $container->get(SiteRepository::class);
        $settings = $site->settings();
        self::assertInstanceOf(Settings::class, $settings);
        $settings->changeUsage($enabled, 125, $respectPrivacySignals);
        $site->saveSettings($settings);
        $legal = $container->get(LegalContent::class);
        $locks = new LockFactory(new InMemoryStore());
        $otherEm = new EntityManager($em->getConnection(), $em->getConfiguration());
        $parallel = new AdministerSettings(new DoctrineSiteRepository($otherEm, self::getContainer()->get(\App\Core\Shared\Application\ModuleSettings::class)), $legal, $locks);
        $winner = $parallel->read('security');
        self::assertIsArray($winner);
        unset($winner['usagePrivacy']);
        $winner['usage'] = ['enabled' => false, 'retentionDays' => 125, 'respectPrivacySignals' => true];

        $factory = $this->createMock(LockFactory::class);
        $factory->expects(self::once())->method('createLock')->willReturnCallback(function (string $key) use ($locks, $parallel, $winner): SharedLockInterface {
            $held = $locks->createLock($key);
            $waiting = $this->createMock(SharedLockInterface::class);
            $waiting->expects(self::once())->method('acquire')->with(true)->willReturnCallback(
                static function () use ($parallel, $winner, $held): bool {
                    // The other administrator finishes while this request waits for the settings lock.
                    $saved = $parallel->replace('security', $winner);
                    self::assertIsArray($saved);
                    self::assertArrayHasKey('usage', $saved);
                    self::assertSame($winner['usage'], $saved['usage']);

                    return $held->acquire(true);
                },
            );
            $waiting->expects(self::once())->method('release')->willReturnCallback($held->release(...));

            return $waiting;
        });
        $first = new AdministerSettings($site, $legal, $factory);
        $loser = $first->read('security');
        self::assertIsArray($loser);
        unset($loser['usagePrivacy']);
        $loser['antispam']['budgets']['mailsPerHour'] = 7;

        try {
            $first->replace('security', $loser);
            self::fail('The stale transition needs a new acknowledgement.');
        } catch (Rejected $rejected) {
            self::assertSame([['field' => $confirmation, 'code' => 'confirmation_required']], $rejected->violations);
        }

        $em->clear();
        $stored = $first->read('security');
        self::assertIsArray($stored);
        self::assertArrayHasKey('usage', $stored);
        self::assertSame($winner['usage'], $stored['usage']);
        self::assertSame($winner['antispam'], $stored['antispam']);
        $otherEm->clear();
    }

    /** @return iterable<string, array{bool, bool, string}> */
    public static function transitions(): iterable
    {
        yield 'counting was disabled' => [true, true, 'confirmUsage'];

        yield 'privacy signals were restored' => [false, false, 'confirmPrivacySignals'];
    }

    public function testEveryAreaLoadsAndSavesUnderTheSameLockAndReleasesIt(): void
    {
        $container = self::getContainer();
        $container->get(SettingsSeeder::class)->seed();
        $site = $container->get(SiteRepository::class);
        $locks = new LockFactory(new InMemoryStore());
        $factory = $this->createMock(LockFactory::class);
        $keys = [];
        $probe = null;
        $factory->expects(self::atLeastOnce())->method('createLock')->willReturnCallback(
            static function (string $key) use ($locks, &$keys, &$probe): SharedLockInterface {
                $keys[] = $key;
                $probe = $locks->createLock($key);

                return $locks->createLock($key);
            },
        );
        $guarded = $this->createMock(SiteRepository::class);
        $guarded->expects(self::atLeastOnce())->method('settings')->willReturnCallback(static function (bool $fresh = false) use ($site, &$probe): ?Settings {
            if ($fresh) {
                self::assertInstanceOf(SharedLockInterface::class, $probe);
                self::assertFalse($probe->acquire(false), 'The load must hold the settings lock.');
            }

            return $site->settings($fresh);
        });
        $guarded->expects(self::atLeastOnce())->method('saveSettings')->willReturnCallback(static function (Settings $settings) use ($site, &$probe): void {
            self::assertInstanceOf(SharedLockInterface::class, $probe);
            self::assertFalse($probe->acquire(false), 'The save must still hold the settings lock.');
            $site->saveSettings($settings);
        });
        $administer = new AdministerSettings($guarded, $container->get(LegalContent::class), $factory);

        foreach (SettingsAreas::AREAS as $area) {
            $payload = $administer->read($area);
            self::assertIsArray($payload);
            unset(
                $payload['usagePrivacy'],
                $payload['legal']['termsAvailable'],
                $payload['cookieNotice']['customPrivacy'],
                $payload['cookieNotice']['locales'],
            );
            $saved = $administer->replace($area, $payload);
            self::assertIsArray($saved);
            unset(
                $saved['usagePrivacy'],
                $saved['legal']['termsAvailable'],
                $saved['cookieNotice']['customPrivacy'],
                $saved['cookieNotice']['locales'],
            );
            self::assertSame($payload, $saved);
            self::assertInstanceOf(SharedLockInterface::class, $probe);
            self::assertTrue($probe->acquire(false), 'The completed save must release the settings lock.');
            $probe->release();
        }

        self::assertCount(1, array_unique($keys));
    }
}
