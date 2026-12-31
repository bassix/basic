<?php

declare(strict_types=1);

namespace App\Tests\Support;

use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Identity\Application\PermissionCatalog;
use App\Core\Identity\Domain\Profile;
use App\Core\Shared\Application\ProjectNamespace;
use App\Core\Shared\Infrastructure\Config\ModuleManifest;
use Symfony\Component\Routing\Route;
use Symfony\Component\Routing\RouteCollection;
use Symfony\Component\Routing\RouterInterface;

/**
 * R-42-13 leaves a project module no exception: while it is off, every operation it owns answers like an unknown
 * address and no profile holds one of its actions. What a module owns follows from its namespace and from the place
 * of its code, never from the gate's own answer, so an operation or action the gate lets through shows up here.
 *
 * @phpstan-import-type ModuleDefinition from ModuleManifest
 */
trait ProjectModuleReach
{
    private const string UNKNOWN_ADDRESS = '/api/unknown-module-contract';

    /**
     * @param array<string, ModuleDefinition> $modules
     *
     * @return list<string> the operations and the actions of the project modules that are reachable at this moment
     */
    private function reachable(Client $client, array $modules): array
    {
        $container = self::getContainer();
        $routes = $container->get(RouterInterface::class)->getRouteCollection();
        $unknown = $client->request('GET', self::UNKNOWN_ADDRESS);
        $hidden = [$unknown->getStatusCode(), $unknown->getContent(false)];
        $reachable = [];

        foreach ($modules as $id => $module) {
            $name = ProjectNamespace::nameOf($id);

            if (null === $name) {
                continue;
            }

            foreach ($this->operationsOf($name, $module, $routes) as $route) {
                $path = preg_replace('/\{[^}]+\}/', 'unknown', $route->getPath()) ?? $route->getPath();

                foreach ([] === $route->getMethods() ? ['GET'] : $route->getMethods() as $method) {
                    $response = $client->request($method, $path);

                    if ($hidden !== [$response->getStatusCode(), $response->getContent(false)]) {
                        $reachable[] = $method . ' ' . $path;
                    }
                }
            }

            foreach (Profile::cases() as $profile) {
                foreach ($container->get(PermissionCatalog::class)->actionsFor($profile) as $action) {
                    if (ProjectNamespace::ownsAction($name, $action)) {
                        $reachable[] = $profile->value . ' ' . $action;
                    }
                }
            }
        }

        return $reachable;
    }

    /**
     * @param ModuleDefinition $module
     *
     * @return array<string, Route> by route name
     */
    private function operationsOf(string $name, array $module, RouteCollection $routes): array
    {
        $namespace = 'App\\Project\\' . $module['context'] . '\\';

        return array_filter($routes->all(), static function (Route $route) use ($name, $namespace): bool {
            $class = $route->getDefault('_api_resource_class') ?? $route->getDefault('_controller');

            return ProjectNamespace::ownsRoute($name, $route->getPath()) || (\is_string($class) && str_starts_with($class, $namespace));
        });
    }
}
