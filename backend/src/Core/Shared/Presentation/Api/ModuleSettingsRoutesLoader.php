<?php

declare(strict_types=1);

namespace App\Core\Shared\Presentation\Api;

use App\Core\Shared\Application\ProjectNamespace;
use App\Core\Shared\Infrastructure\Config\ModuleManifest;
use App\Core\Shared\Module\ModuleRegistry;
use Symfony\Component\Config\Loader\Loader;
use Symfony\Component\DependencyInjection\Attribute\AutoconfigureTag;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\Routing\Route;
use Symfony\Component\Routing\RouteCollection;

/**
 * Compile permissions into route defaults before the normal access and fresh-password checks.
 *
 * @phpstan-import-type ModuleDefinition from ModuleManifest
 */
#[AutoconfigureTag('routing.loader')]
final class ModuleSettingsRoutesLoader extends Loader
{
    /** @param array<string, ModuleDefinition> $modules */
    public function __construct(#[Autowire('%app.modules%')] private readonly array $modules = [])
    {
        parent::__construct();
    }

    public function load(mixed $resource, ?string $type = null): RouteCollection
    {
        $routes = new RouteCollection();
        $reads = $writes = [];

        foreach (ModuleRegistry::settings() as $id => $module) {
            if (null !== $module->settingsRead) {
                $reads[$module->settingsRead][] = $id;
            }

            if (null !== $module->settingsWrite) {
                $writes[$module->settingsWrite][] = $id;
            }
        }

        foreach ($reads as $action => $ids) {
            $this->register($routes, $action, $ids, false);
        }

        foreach ($writes as $action => $ids) {
            $this->register($routes, $action, $ids, true);
        }

        foreach ($this->modules as $id => $module) {
            $name = ProjectNamespace::nameOf($id);

            if (null === $name || !isset($module['settings'])) {
                continue;
            }
            $path = "/api/admin/project/$name/settings";
            $routes->add($id . '_settings_read', new Route($path, [
                '_controller' => ModuleSettingsController::class . '::read',
                '_action'     => "project.$name.read",
                'id'          => $id,
            ], methods: ['GET']));
            $routes->add($id . '_settings_write', new Route($path, [
                '_controller'     => ModuleSettingsController::class . '::replace',
                '_action'         => "project.$name.write",
                '_fresh_password' => true,
                'id'              => $id,
            ], methods: ['PUT']));

            if (isset($module['public_route'])) {
                $routes->add($id . '_availability', new Route("/api/project/$name", [
                    '_controller' => ModuleSettingsController::class . '::availability',
                    'id'          => $id,
                    'field'       => $module['public_route'],
                ], methods: ['GET']));
            }
        }

        return $routes;
    }

    public function supports(mixed $resource, ?string $type = null): bool
    {
        return 'module_settings' === $type;
    }

    /** @param list<string> $ids */
    private function register(RouteCollection $routes, string $action, array $ids, bool $write): void
    {
        $defaults = [
            '_controller' => ModuleSettingsController::class . ($write ? '::replace' : '::read'),
            '_action'     => $action,
        ];

        if ($write) {
            $defaults['_fresh_password'] = true;
        }

        $name = str_replace('.', '_', str_replace('settings.', 'module.', $action));
        $routes->add($name, new Route('/api/admin/modules/{id}/settings', $defaults, ['id' => implode('|', $ids)], methods: [$write ? 'PUT' : 'GET']));
    }
}
