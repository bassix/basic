<?php

declare(strict_types=1);

namespace App\Tests\Unit\Shared;

use App\Core\Contact\Infrastructure\Storage\LocalContactAttachmentFiles;
use App\Core\Mail\Infrastructure\Persistence\FilesystemMailSnapshotStore;
use App\Core\Media\Application\MediaWriteLock;
use App\Core\Media\Infrastructure\VerifiedMediaFiles;
use App\Core\Shared\Infrastructure\Config\StorageRootPass;
use App\Kernel;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Symfony\Component\Config\FileLocator;
use Symfony\Component\Config\Loader\LoaderResolver;
use Symfony\Component\Config\Resource\GlobResource;
use Symfony\Component\Config\Resource\ResourceInterface;
use Symfony\Component\DependencyInjection\ContainerBuilder;
use Symfony\Component\DependencyInjection\Loader\Configurator\ContainerConfigurator;
use Symfony\Component\DependencyInjection\Loader\PhpFileLoader;
use Symfony\Component\DependencyInjection\Loader\YamlFileLoader;
use Symfony\Component\Filesystem\Filesystem;
use Symfony\Component\Finder\Finder;

#[Group('critical')]
final class KernelProjectConfigTest extends TestCase
{
    public function testContainerConfigurationRefusesProductionAndMissingInstallationOverrides(): void
    {
        $previous = getenv('APP_MODULES_OVERRIDE');
        $path = sys_get_temp_dir() . '/missing-module-override-' . bin2hex(random_bytes(4));

        try {
            putenv('APP_MODULES_OVERRIDE=' . $path);

            foreach (['prod', 'dev'] as $environment) {
                $kernel = new Kernel($environment, false);
                $builder = new ContainerBuilder();
                $loader = new PhpFileLoader($builder, new FileLocator());
                $instanceof = [];
                $configurator = new ContainerConfigurator($builder, $loader, $instanceof, __FILE__, __FILE__);

                try {
                    new \ReflectionMethod($kernel, 'configureContainer')->invoke($kernel, $configurator);
                    self::fail('Invalid installation override accepted by the kernel.');
                } catch (\InvalidArgumentException $error) {
                    self::assertSame('prod' === $environment
                        ? 'APP_MODULES_OVERRIDE is refused in production; build-outs use config/project/modules.yaml.'
                        : 'APP_MODULES_OVERRIDE must name a readable file at an absolute path.', $error->getMessage());
                }
            }
        } finally {
            putenv(false === $previous ? 'APP_MODULES_OVERRIDE' : 'APP_MODULES_OVERRIDE=' . $previous);
        }
    }

    public function testTheHostKeyIsAllowedInProductionAndRefusedWhenItNamesAnythingElse(): void
    {
        $previous = getenv('APP_MODULES_AVAILABLE');

        try {
            putenv('APP_MODULES_AVAILABLE=comments');
            $modules = $this->modulesOf(new Kernel('prod', false));
            self::assertTrue($modules['comments']['available']);
            self::assertFalse($modules['comments']['default']);

            putenv('APP_MODULES_AVAILABLE');
            self::assertFalse($this->modulesOf(new Kernel('prod', false))['comments']['available']);

            foreach (['project_services', 'no_such_module', 'Comments', 'newsletter'] as $refused) {
                putenv('APP_MODULES_AVAILABLE=' . $refused);

                try {
                    $this->modulesOf(new Kernel('prod', false));
                    self::fail('The host key accepted ' . $refused . '.');
                } catch (\InvalidArgumentException $error) {
                    self::assertStringStartsWith('APP_MODULES_AVAILABLE', $error->getMessage());
                }
            }
        } finally {
            putenv(false === $previous ? 'APP_MODULES_AVAILABLE' : 'APP_MODULES_AVAILABLE=' . $previous);
        }
    }

    public function testANonStringHostKeyIsRefused(): void
    {
        $_SERVER['APP_MODULES_AVAILABLE'] = ['comments'];

        try {
            $this->expectException(\InvalidArgumentException::class);
            $this->expectExceptionMessageMatches('/' . preg_quote('APP_MODULES_AVAILABLE must be a comma-separated list of module ids.', '/') . '/');

            $this->modulesOf(new Kernel('prod', false));
        } finally {
            unset($_SERVER['APP_MODULES_AVAILABLE']);
        }
    }

    public function testProjectYamlFilesAreTrackedAsAGlobSoANewFileInvalidatesTheDevCache(): void
    {
        $kernel = new Kernel('dev', true);
        $container = new ContainerBuilder();
        new \ReflectionMethod($kernel, 'build')->invoke($kernel, $container);

        $globs = array_filter($container->getResources(), static fn (ResourceInterface $resource): bool => $resource instanceof GlobResource);
        $projectGlob = array_filter($globs, static fn (GlobResource $glob): bool => str_contains((string) $glob, '/config/project'));

        self::assertNotEmpty($projectGlob, 'config/project/*.yaml is not a container resource; a new project file needs a cache clear in dev.');
        self::assertContains($kernel->getProjectDir() . '/config/modules.yaml', array_map(static fn (ResourceInterface $resource): string => (string) $resource, $container->getResources()));
        $files = array_filter($container->getResources(), static fn (ResourceInterface $resource): bool => $resource instanceof \Symfony\Component\Config\Resource\FileResource);

        foreach (['modules.yaml', 'permissions.yaml'] as $file) {
            self::assertContains($kernel->getProjectDir() . '/config/project/' . $file, array_map(static fn (ResourceInterface $resource): string => (string) $resource, $files), 'Editing project data must invalidate the compiled parameters.');
        }
    }

    /** The boot call site (#2111): the kernel of each environment hands its own name to Kernel::modules(). */
    #[DataProvider('bootedEnvironments')]
    public function testTheBootedKernelHonoursTheProjectModuleFileOutsideTheTestEnvironment(string $environment, bool $pinned): void
    {
        $projectDir = sys_get_temp_dir() . '/kernel-boot-modules-' . bin2hex(random_bytes(4));
        mkdir($projectDir . '/config/project', 0o700, true);
        copy(\dirname(__DIR__, 3) . '/config/modules.yaml', $projectDir . '/config/modules.yaml');
        file_put_contents($projectDir . '/config/services.yaml', "services: {}\n");
        file_put_contents($projectDir . '/config/project/modules.yaml', "modules:\n    newsletter: { available: false, services: { archive: { kind: external, provider: own } } }\n");
        $kernel = new class($environment, true, $projectDir) extends Kernel {
            public function __construct(string $environment, bool $debug, private readonly string $dir)
            {
                parent::__construct($environment, $debug);
            }

            public function getProjectDir(): string
            {
                return $this->dir;
            }
        };
        $builder = new ContainerBuilder();
        $locator = new FileLocator();
        $loader = new PhpFileLoader($builder, $locator);
        $loader->setResolver(new LoaderResolver([new YamlFileLoader($builder, $locator), $loader]));
        $instanceof = [];

        try {
            new \ReflectionMethod($kernel, 'configureContainer')->invoke($kernel, new ContainerConfigurator($builder, $loader, $instanceof, __FILE__, __FILE__));
            self::assertSame($pinned, $builder->getParameter('app.modules')['newsletter']['available']);
            self::assertSame($pinned ? null : 'external', $builder->getParameter('app.modules')['newsletter']['services']['archive']['kind'] ?? null);
        } finally {
            unlink($projectDir . '/config/project/modules.yaml');
            rmdir($projectDir . '/config/project');
            unlink($projectDir . '/config/services.yaml');
            unlink($projectDir . '/config/modules.yaml');
            rmdir($projectDir . '/config');
            rmdir($projectDir);
        }
    }

    /** @return iterable<string, array{string, bool}> */
    public static function bootedEnvironments(): iterable
    {
        yield 'prod' => ['prod', false];

        yield 'dev' => ['dev', false];

        yield 'test' => ['test', true];
    }

    /** A release layout reaches its storage through links; the kernel resolves them once and every user gets that path (#2284). */
    public function testTheResolvedStorageRootsReachTheServices(): void
    {
        $directory = realpath(sys_get_temp_dir()) . '/kernel-media-root-' . bin2hex(random_bytes(4));
        $files = new Filesystem();
        $files->mkdir([$directory . '/shared/media', $directory . '/shared/mail', $directory . '/releases/1/var', $directory . '/releases/1/config/project'], 0o700);
        $files->copy(\dirname(__DIR__, 3) . '/config/modules.yaml', $directory . '/releases/1/config/modules.yaml');
        $files->symlink($directory . '/shared/media', $directory . '/releases/1/var/media');
        $files->symlink($directory . '/shared/mail', $directory . '/releases/1/var/mail');
        $files->symlink($directory . '/releases/1', $directory . '/current');
        $users = [VerifiedMediaFiles::class => 'storage', MediaWriteLock::class => 'storage', LocalContactAttachmentFiles::class => 'directory', FilesystemMailSnapshotStore::class => 'root'];
        $definitions = implode('', array_map(static fn (string $class): string => '    ' . $class . ": { autowire: true, public: true }\n", array_keys($users)));
        file_put_contents($directory . '/releases/1/config/services.yaml', "parameters:\n    app.media_dir: '%kernel.project_dir%/var/media'\n    app.mail_dir: '%kernel.project_dir%/var/mail'\n    app.newsletter.ledger_dir: '%kernel.project_dir%/var/mail'\n    app.identity.ledger_dir: '%kernel.project_dir%/var/mail'\nservices:\n" . $definitions);
        $kernel = new class('prod', false, $directory . '/current') extends Kernel {
            public function __construct(string $environment, bool $debug, private readonly string $dir)
            {
                parent::__construct($environment, $debug);
            }

            public function getProjectDir(): string
            {
                return $this->dir;
            }
        };
        $builder = new ContainerBuilder();
        $locator = new FileLocator();
        $loader = new PhpFileLoader($builder, $locator);
        $loader->setResolver(new LoaderResolver([new YamlFileLoader($builder, $locator), $loader]));
        $instanceof = [];
        // The other passes need services of the full configuration; this one must be among those that the kernel registers.
        $registered = new ContainerBuilder();
        new \ReflectionMethod($kernel, 'build')->invoke(new Kernel('prod', false), $registered);
        $passes = array_filter($registered->getCompilerPassConfig()->getBeforeOptimizationPasses(), static fn (object $pass): bool => $pass instanceof StorageRootPass);
        self::assertCount(1, $passes);

        foreach ($passes as $pass) {
            $builder->addCompilerPass($pass);
        }

        try {
            new \ReflectionMethod($kernel, 'configureContainer')->invoke($kernel, new ContainerConfigurator($builder, $loader, $instanceof, __FILE__, __FILE__));
            $builder->setParameter('kernel.project_dir', $kernel->getProjectDir());
            // It names parameters of the full services.yaml, which this small container does not load.
            $builder->setParameter('app.module_settings', []);
            $builder->compile(true);
            self::assertSame($directory . '/shared/media', $builder->getParameter('app.media_dir'));

            foreach (['app.mail_dir', 'app.newsletter.ledger_dir', 'app.identity.ledger_dir'] as $parameter) {
                self::assertSame($directory . '/shared/mail', $builder->getParameter($parameter));
            }

            foreach ($users as $class => $property) {
                $service = $builder->get($class);
                self::assertInstanceOf($class, $service);
                $path = new \ReflectionProperty($class, $property)->getValue($service);
                self::assertIsString($path);
                self::assertStringStartsWith($directory . '/shared/' . ('root' === $property ? 'mail' : 'media'), $path, $class);
            }
        } finally {
            $files->remove($directory);
        }
    }

    public function testNoServiceTakesTheMediaFolderFromTheProjectDirectory(): void
    {
        $backend = \dirname(__DIR__, 3);
        $found = [];

        foreach (new Finder()->files()->in([$backend . '/src', $backend . '/config'])->name(['*.php', '*.yaml']) as $file) {
            $uses = (string) preg_replace('/^\s*app\.media_dir:.*$/m', '', $file->getContents());

            if (str_contains($uses, '%kernel.project_dir%/var/media')) {
                $found[] = $file->getRelativePathname();
            }
        }
        self::assertSame([], $found, 'Use %app.media_dir%: the kernel resolved it once.');
    }

    public function testAKernelWithoutAProjectConfigFolderStillBuilds(): void
    {
        $projectDir = sys_get_temp_dir() . '/kernel-no-project-' . bin2hex(random_bytes(4));
        mkdir($projectDir . '/config', 0o700, true);
        $kernel = new class('dev', true, $projectDir) extends Kernel {
            public function __construct(string $environment, bool $debug, private readonly string $dir)
            {
                parent::__construct($environment, $debug);
            }

            public function getProjectDir(): string
            {
                return $this->dir;
            }
        };
        $container = new ContainerBuilder();

        try {
            new \ReflectionMethod($kernel, 'build')->invoke($kernel, $container);
        } finally {
            rmdir($projectDir . '/config');
            rmdir($projectDir);
        }

        $projectGlob = array_filter($container->getResources(), static fn (ResourceInterface $resource): bool => $resource instanceof GlobResource && str_contains((string) $resource, '/config/project'));
        self::assertSame([], $projectGlob);
    }

    /** @return array<string, array{available: bool, default: bool}> */
    private function modulesOf(Kernel $kernel): array
    {
        return $kernel->installationModules($kernel->getProjectDir() . '/config');
    }
}
