<?php

declare(strict_types=1);

namespace App;

use App\Core\Identity\Infrastructure\ProjectPermissionCatalog;
use App\Core\Shared\Infrastructure\Config\DatabaseSelection;
use App\Core\Shared\Infrastructure\Config\ModuleManifest;
use App\Core\Shared\Module\ModuleCollection;
use App\Core\Shared\Module\ModuleRegistry;
use Symfony\Bundle\FrameworkBundle\Kernel\MicroKernelTrait;
use Symfony\Component\Config\Loader\LoaderInterface;
use Symfony\Component\Config\Resource\FileExistenceResource;
use Symfony\Component\Config\Resource\FileResource;
use Symfony\Component\Config\Resource\GlobResource;
use Symfony\Component\DependencyInjection\ContainerBuilder;
use Symfony\Component\DependencyInjection\Loader\Configurator\ContainerConfigurator;
use Symfony\Component\HttpKernel\Kernel as BaseKernel;

/** @phpstan-import-type ModuleDefinition from ModuleManifest */
class Kernel extends BaseKernel
{
    use MicroKernelTrait;

    /** Files in config/project/ that carry data for a starter service and are not loaded as container configuration. */
    private const array PROJECT_DATA_FILES = ['media-keys.yaml', 'modules.yaml', 'permissions.yaml'];

    public function boot(): void
    {
        // Resolve DB=mariadb|postgres|sqlite into DATABASE_URL before the container reads its environment variables.
        DatabaseSelection::apply($this->getProjectDir());

        $alreadyBooted = $this->booted;
        parent::boot();

        if (!$alreadyBooted) {
            $suffix = $this->getContainer()->getParameter('app.cookie_suffix');

            if (!\is_string($suffix) || 1 !== preg_match('/\A(?:-[a-z0-9][a-z0-9-]{0,31})?\z/', $suffix)) {
                throw new \InvalidArgumentException('APP_COOKIE_SUFFIX must be empty or a hyphen followed by 1 to 32 lowercase letters, digits or hyphens, starting with a letter or digit.');
            }

            $collection = $this->getContainer()->get(ModuleCollection::class);
            \assert($collection instanceof ModuleCollection);
            ModuleRegistry::initialize($collection);
        }
    }

    /**
     * The module manifest of an environment. Only `test` pins the starter modules to the starter manifest, whatever the
     * project file says (#2111); `dev`, `prod` and every other value honour the project file. KernelModulesTest guards it.
     *
     * @return array<string, ModuleDefinition>
     */
    public static function modules(string $configDir, string $environment, string $installationOverride = '', string $available = ''): array
    {
        return ModuleManifest::load($configDir . '/modules.yaml', $configDir . '/project/modules.yaml', $installationOverride, 'test' === $environment, $available);
    }

    /**
     * The module manifest of this installation: the starter manifest, the project file and two build-time host values.
     * Both are read from the process environment (getenv, then $_SERVER and $_ENV, so backend/.env* counts where Dotenv
     * loads it), never from a request; a changed value needs a new container build (a cleared cache; in production a
     * container start, because its cache lives in a tmpfs).
     *
     * Public for the deployment check (bin/modules-check.php) and the tests; build-time only, never reached by a request.
     *
     * @return array<string, ModuleDefinition>
     */
    public function installationModules(string $configDir): array
    {
        // Build-time test installation data; changing the environment value requires a cleared cache.
        $env = getenv() + $_SERVER + $_ENV;
        $modulesOverride = $env['APP_MODULES_OVERRIDE'] ?? '';

        if (!\is_string($modulesOverride)) {
            throw new \InvalidArgumentException('APP_MODULES_OVERRIDE must name a readable file at an absolute path.');
        }

        if ('prod' === $this->environment && '' !== $modulesOverride) {
            throw new \InvalidArgumentException('APP_MODULES_OVERRIDE is refused in production; build-outs use config/project/modules.yaml.');
        }
        $available = $env['APP_MODULES_AVAILABLE'] ?? '';

        if (!\is_string($available)) {
            throw new \InvalidArgumentException('APP_MODULES_AVAILABLE must be a comma-separated list of module ids.');
        }
        // Host decision of one environment (allowed in production, unlike the override above): it only makes a module that the
        // starter withholds available. An administrator still switches it on, and the module's own gates stay in force.

        return self::modules($configDir, $this->environment, $modulesOverride, $available);
    }

    protected function buildContainer(): ContainerBuilder
    {
        $container = parent::buildContainer();

        // Each folder of services is listed once more for the hash that tells the dev cache of a new file, and on Linux that takes
        // about 14 MiB. By itself Symfony does it at the very end, on top of the compiled container; here there is room (#3066).
        foreach ($container->getResources() as $resource) {
            if ($resource instanceof GlobResource) {
                $resource->__serialize();
            }
        }

        return $container;
    }

    protected function build(ContainerBuilder $container): void
    {
        $container->addResource(new FileExistenceResource($this->getProjectDir() . '/var/cache/content-model.yaml'));
        $passes = __DIR__ . '/../config/compiler-passes.php';
        $container->addResource(new FileResource($passes));
        (require $passes)($container);
        $manifest = $this->getConfigDir() . '/modules.yaml';

        if (is_file($manifest)) {
            $container->addResource(new FileResource($manifest));
        }
        // A project file that is added later invalidates the dev cache (the imports below only track files that exist, #1234).
        // A build-out without config/project must still boot, so the resource is registered only when the folder exists.
        $projectConfig = $this->getConfigDir() . '/project';

        if (is_dir($projectConfig)) {
            $container->addResource(new GlobResource($projectConfig, '/*.yaml', false));

            foreach (self::PROJECT_DATA_FILES as $file) {
                if (is_file($projectConfig . '/' . $file)) {
                    $container->addResource(new FileResource($projectConfig . '/' . $file));
                }
            }
        }
    }

    /**
     * @return list<string> An array of allowed values for APP_ENV
     */
    private function getAllowedEnvs(): array
    {
        return ['prod', 'dev', 'test'];
    }

    private function configureContainer(ContainerConfigurator $container, ?LoaderInterface $loader = null, ?ContainerBuilder $builder = null): void
    {
        $configDir = $this->getConfigDir();
        $modules = $this->installationModules($configDir);

        $container->import($configDir . '/{packages}/*.yaml');
        $container->import($configDir . '/{packages}/' . $this->environment . '/*.yaml');
        $container->import($configDir . '/services.yaml');
        $permissions = ProjectPermissionCatalog::load($configDir . '/project/permissions.yaml');
        ModuleManifest::assertGranted($modules, array_merge(...array_values($permissions)));
        $container->parameters()->set('app.modules', $modules);
        $schemas = [];

        foreach ($modules as $id => $definition) {
            if (isset($definition['settings'])) {
                $schemas[$id] = $definition['settings'];
            }
        }

        foreach (ModuleRegistry::all() as $id => $module) {
            if ([] === $module->settings) {
                continue;
            }
            $fields = $module->settings;

            if ('optional' !== ($modules[$id]['kind'] ?? null)) {
                throw new \InvalidArgumentException("Unknown settings owner $id.");
            }
            Core\Shared\Application\ModuleSchema::validate($id, $fields);
            $schemas[$id] = $fields;
        }
        $container->parameters()->set('app.module_settings', $schemas);
        $container->parameters()->set('app.project_permissions', $permissions);
        $container->import($configDir . '/{services}_' . $this->environment . '.yaml');

        // Build-out configuration is loaded last and may override everything above.
        // Project data files are read by their dedicated loaders, never imported as container configuration.
        $files = glob($configDir . '/project/*.yaml');

        foreach (false === $files ? [] : $files as $file) {
            if (!\in_array(basename($file), self::PROJECT_DATA_FILES, true)) {
                $container->import($file);
            }
        }
        // Startup writes this build-time override on the writable cache volume, before any console or FPM boot.
        $container->import($this->getProjectDir() . '/var/cache/content-model.yaml', ignoreErrors: true);

        // The build-out must ship fragments only for languages it offers, even in the pinned starter test suite.
        if ('test' === $this->environment && null !== $builder && $builder->hasParameter('app.locales') && is_array($builder->getParameter('app.locales'))) {
            $builder->setParameter('app.project_privacy_locales', $builder->getParameter('app.locales'));
        }
        // Test only: pins the starter languages for the starter tests (config/pins/test.yaml); nothing exists for dev and prod.
        $container->import($configDir . '/{pins}/' . $this->environment . '.yaml');
    }
}
