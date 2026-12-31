<?php

declare(strict_types=1);

namespace App\Tests\Integration\Site;

use App\Tests\Support\NativeLockStore;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Lock\LockFactory;

/** An empty LOCK_DSN (the .env.dist and compose default) must not break `bin/console` calls (#985). */
#[Group('critical')]
final class LockDefaultTest extends KernelTestCase
{
    public function testNativeLocksUseATemporaryDirectoryPerCheckoutAndWorker(): void
    {
        $checkout = substr(hash('sha256', self::bootKernel()->getProjectDir()), 0, 16);
        $directory = sys_get_temp_dir() . '/basic-lock-' . $checkout;
        self::assertSame('flock://' . $directory, NativeLockStore::dsn(false));
        self::assertSame('flock://' . $directory . '-2', NativeLockStore::dsn('2'));
        self::assertDirectoryExists($directory);
        self::assertDirectoryExists($directory . '-2');
        self::assertNotSame('flock', $_SERVER['LOCK_DSN'] ?? getenv('LOCK_DSN'));

        if ('1' === getenv('TEST_NATIVE_FLOCK')) {
            $expected = NativeLockStore::dsn(getenv('TEST_TOKEN'));
            self::assertSame($expected, $_SERVER['LOCK_DSN']);
            self::assertSame($expected, getenv('LOCK_DSN'));
            self::assertNotContains('LOCK_DSN', explode(',', $_SERVER['SYMFONY_DOTENV_VARS'] ?? ''));
            self::assertNotContains('LOCK_DSN', explode(',', $_ENV['SYMFONY_DOTENV_VARS'] ?? ''));
        }
    }

    public function testAnEmptyLockDsnFallsBackToTheDatabaseStore(): void
    {
        $previous = [$_SERVER['LOCK_DSN'] ?? null, $_ENV['LOCK_DSN'] ?? null, getenv('LOCK_DSN')];
        $_SERVER['LOCK_DSN'] = $_ENV['LOCK_DSN'] = '';
        putenv('LOCK_DSN=');

        try {
            self::bootKernel();
            $lock = self::getContainer()->get('lock.factory');
            self::assertInstanceOf(LockFactory::class, $lock);
            $held = $lock->createLock('lock-default-test-' . bin2hex(random_bytes(4)));
            self::assertTrue($held->acquire(), 'The lock factory works with an empty LOCK_DSN.');
            $held->release();
        } finally {
            [$_SERVER['LOCK_DSN'], $_ENV['LOCK_DSN']] = [$previous[0], $previous[1]];
            false === $previous[2] ? putenv('LOCK_DSN') : putenv('LOCK_DSN=' . $previous[2]);
            self::ensureKernelShutdown();
        }
    }
}
