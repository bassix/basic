<?php

declare(strict_types=1);

namespace App\Tests\Integration\Shared;

use Doctrine\DBAL\Connection;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Lock\LockFactory;

/**
 * A password with characters that need URL encoding reaches Doctrine as it was set (#2283). The URLs are the ones that
 * docker/php/docker-entrypoint.sh derives (bin/tests/php-entrypoint.test.sh holds the same pair). No server is contacted.
 */
#[Group('critical')]
final class DatabaseCredentialsTest extends KernelTestCase
{
    private const string PASSWORD = '%40a%b@c:d/e?f#g%kernel.environment%';
    private const string ENCODED = '%2540a%25b%40c%3Ad%2Fe%3Ff%23g%25kernel.environment%25';
    private const array NAMES = ['DB', 'DATABASE_URL', 'LOCK_DSN'];

    /** @var array<string, array{process: string|false, server: mixed, env: mixed}> */
    private array $saved = [];

    protected function setUp(): void
    {
        foreach (self::NAMES as $name) {
            $this->saved[$name] = ['process' => getenv($name), 'server' => $_SERVER[$name] ?? null, 'env' => $_ENV[$name] ?? null];
        }
    }

    protected function tearDown(): void
    {
        parent::tearDown();

        foreach ($this->saved as $name => $value) {
            putenv(false === $value['process'] ? $name : $name . '=' . $value['process']);
            unset($_SERVER[$name], $_ENV[$name]);

            if (null !== $value['server']) {
                $_SERVER[$name] = $value['server'];
            }

            if (null !== $value['env']) {
                $_ENV[$name] = $value['env'];
            }
        }
    }

    /** @return iterable<string, array{string, string}> */
    public static function servers(): iterable
    {
        yield 'mariadb' => ['mariadb', 'mysql://user%40name:' . self::ENCODED . '@mariadb:3306/basic?serverVersion=11.4.0-MariaDB'];

        yield 'postgres' => ['postgres', 'postgresql://user%40name:' . self::ENCODED . '@postgres:5432/basic?serverVersion=17'];
    }

    #[DataProvider('servers')]
    public function testThePasswordReachesDoctrineUnchanged(string $engine, string $url): void
    {
        $this->environment(['DB' => $engine, 'DATABASE_URL' => $url, 'LOCK_DSN' => $url]);
        self::bootKernel();
        $parameters = $this->connection()->getParams();

        self::assertTrue(self::PASSWORD === ($parameters['password'] ?? null), 'The password differs from the configured one.');
        self::assertSame('user@name', $parameters['user'] ?? null);
        self::assertInstanceOf(LockFactory::class, self::getContainer()->get('lock.default.factory'), 'The lock store reads the same URL.');
    }

    /** @return iterable<string, array{string}> */
    public static function placeholders(): iterable
    {
        yield 'of the kernel' => ['%kernel.environment%.sqlite'];

        yield 'of the environment' => ['%env(NAME)%.sqlite'];

        yield 'of any other parameter' => ['%database_name%'];

        yield 'in the middle of a name' => ['site-%tenant%.sqlite'];

        yield 'that reads like two encoded characters' => ['%db_name%backup.sqlite'];

        yield 'written twice, the old workaround' => ['%%40.sqlite'];

        yield 'a single sign' => ['100%.sqlite'];
    }

    #[DataProvider('placeholders')]
    public function testAnotherPlaceholderIsRefusedInsteadOfNamingANewDatabaseFile(string $file): void
    {
        $directory = 'sqlite:///%kernel.project_dir%/var/data/';

        foreach ([
            'DATABASE_URL' => ['DB' => 'sqlite', 'DATABASE_URL' => $directory . $file, 'LOCK_DSN' => 'flock'],
            'LOCK_DSN'     => ['DB' => 'sqlite', 'DATABASE_URL' => $directory . 'basic.sqlite', 'LOCK_DSN' => $directory . $file],
        ] as $name => $environment) {
            $this->environment($environment);

            try {
                self::bootKernel();
                self::fail($name . ' was accepted.');
            } catch (\InvalidArgumentException $error) {
                self::assertSame($name . ' holds a placeholder that is not supported; only %kernel.project_dir% is.', $error->getMessage());
            }
        }
    }

    #[DataProvider('servers')]
    public function testAPlaceholderInTheAddressOfAServerIsRefused(string $engine, string $url): void
    {
        foreach (['/%database_name%?', '/%db_name%?'] as $name) {
            $this->environment(['DB' => $engine, 'DATABASE_URL' => str_replace('/basic?', $name, $url), 'LOCK_DSN' => 'flock']);

            try {
                self::bootKernel();
                self::fail($name . ' was accepted.');
            } catch (\InvalidArgumentException $error) {
                self::assertStringStartsWith('DATABASE_URL holds a placeholder', $error->getMessage());
                self::assertStringNotContainsString('user', $error->getMessage(), 'The message never shows the value.');
            }
        }
    }

    public function testAnEncodedNameOfASqliteFileIsNoPlaceholder(): void
    {
        $this->environment(['DB' => 'sqlite', 'DATABASE_URL' => 'sqlite:///%kernel.project_dir%/var/data/%C3%A4rger%20100%25.sqlite', 'LOCK_DSN' => 'flock']);
        $kernel = self::bootKernel();

        self::assertSame($kernel->getProjectDir() . '/var/data/ärger 100%.sqlite', $this->connection()->getParams()['path'] ?? null);
    }

    public function testTheSqliteFormStillNamesTheProjectDirectory(): void
    {
        $url = 'sqlite:///%kernel.project_dir%/var/data/basic.sqlite';
        $this->environment(['DB' => 'sqlite', 'DATABASE_URL' => $url, 'LOCK_DSN' => $url]);
        $kernel = self::bootKernel();

        self::assertSame($kernel->getProjectDir() . '/var/data/basic.sqlite', $this->connection()->getParams()['path'] ?? null);
        self::assertInstanceOf(LockFactory::class, self::getContainer()->get('lock.default.factory'));
        self::assertSame('sqlite:///' . $kernel->getProjectDir() . '/var/data/basic.sqlite', $_ENV['LOCK_DSN'] ?? null);
    }

    /** @param array<string, string> $values */
    private function environment(array $values): void
    {
        foreach ($values as $name => $value) {
            putenv($name . '=' . $value);
            $_SERVER[$name] = $_ENV[$name] = $value;
        }
    }

    private function connection(): Connection
    {
        $connection = self::getContainer()->get('doctrine.dbal.default_connection');
        self::assertInstanceOf(Connection::class, $connection);

        return $connection;
    }
}
