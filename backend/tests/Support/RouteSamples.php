<?php

declare(strict_types=1);

namespace App\Tests\Support;

use Symfony\Component\Routing\Route;

/** Concrete paths for route-collection security probes, checked against the router's requirements. */
final class RouteSamples
{
    public static function path(Route $route): string
    {
        return preg_replace_callback('/\{([^}]+)\}/', static function (array $match) use ($route): string {
            $requirement = $route->getRequirement($match[1]);

            foreach ([
                '019a0000-0000-7000-8000-000000000001',
                'en',
                'identity',
                'contact',
                'customers',
                'newsletter',
                'statistics',
                'category',
                'smtp',
                '1',
                'json',
                'v1-' . str_repeat('a', 64),
            ] as $candidate) {
                if (null === $requirement || 1 === preg_match('~^(?:' . $requirement . ')$~D', $candidate)) {
                    return $candidate;
                }
            }

            throw new \LogicException('No sample matches route requirement: ' . $requirement);
        }, $route->getPath()) ?? throw new \LogicException('Invalid route path.');
    }
}
