<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

use App\Core\Site\Domain\ManagedPage;
use App\Core\Site\Domain\NavigationEntry;

/** Collect route claims, keeping foreign conflicts visible during a staged replacement.
 * @phpstan-type Route array{
 *     root: string,
 *     node: string,
 *     id: string,
 *     locale: string,
 *     path: string,
 *     page: ?ManagedPage,
 *     group: ?NavigationEntry,
 * }
 * @phpstan-type Conflict array{
 *     locale: string,
 *     path: string,
 *     id: string,
 *     other: ?string,
 *     reason: string,
 * }
 * @phpstan-type Projection array{
 *     routes: list<Route>,
 *     conflicts: list<Conflict>,
 * } */
final class PageRouteCollector
{
    public const int MAX_PATH_BYTES = 16384;

    /** @var list<Route> */
    private array $routes = [];

    /** @var list<Conflict> */
    private array $conflicts = [];

    /** @var array<string, string> */
    private array $seen = [];

    public function __construct(
        private readonly ReservedPaths $reserved,
        private readonly ?PageRoutePreference $preference,
        private readonly bool $retainReplaced = false,
    ) {
    }

    /** @param Route $route */
    public function add(array $route): void
    {
        $key = $route['locale'] . ':' . $route['path'];
        $id = $route['id'];
        $other = $this->seen[$key] ?? null;
        $winner = null === $other ? null : $this->preference?->winner($id, $other);

        if ($winner === $other && null !== $winner && !$this->retainReplaced) {
            return;
        }

        if (null !== $winner) {
            if (!$this->retainReplaced) {
                $this->routes = array_values(array_filter(
                    $this->routes,
                    static fn (array $previous): bool => $previous['locale'] !== $route['locale'] || $previous['path'] !== $route['path'],
                ));
            }
            unset($this->seen[$key]);
        }
        $reason = match (true) {
            \strlen($route['path']) > self::MAX_PATH_BYTES              => 'long',
            isset($this->seen[$key])                                    => 'taken',
            $this->reserved->contains($route['path'], $route['locale']) => 'reserved',
            default                                                     => null,
        };

        if (null !== $reason) {
            $this->conflicts[] = [
                'locale' => $route['locale'],
                'path'   => $route['path'],
                'id'     => $id,
                'other'  => $this->seen[$key] ?? null,
                'reason' => $reason,
            ];
        }
        $this->seen[$key] = $id;
        $this->routes[] = $route;
    }

    /** @return Projection */
    public function result(): array
    {
        return ['routes' => $this->routes, 'conflicts' => $this->conflicts];
    }
}
