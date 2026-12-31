<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

/**
 * The namespace of a build-out's own modules (R-42-13). It is reserved both ways: the starter ships no id, action,
 * route or table in it, and a project module owns nothing outside it, so a starter update can never collide with one.
 */
final class ProjectNamespace
{
    private const string ID_PREFIX = 'project_';

    private const string ID = '/^project_([a-z][a-z0-9]{0,23})$/D';

    private const string ACTION_PREFIX = 'project.';

    /** Lower-case words joined by dots; what a module may declare inside its own prefix. */
    private const string ACTION_WORDS = '/^[a-z][a-z0-9]*(?:\.[a-z][a-z0-9]*)+$/D';

    /** Admin operations first: they are the ones `ActionGuard` protects by path. */
    private const array ROUTE_ROOTS = ['/api/admin/project', '/api/project'];

    /** Module ids and table names share the prefix. */
    public static function reserves(string $id): bool
    {
        return str_starts_with($id, self::ID_PREFIX);
    }

    /** Whether an action lies in the namespace, whichever module it belongs to. */
    public static function reservesAction(string $action): bool
    {
        return str_starts_with($action, self::ACTION_PREFIX);
    }

    /** The name of a project module (`services` of `project_services`); null for every other id. */
    public static function nameOf(string $id): ?string
    {
        return 1 === preg_match(self::ID, $id, $match) ? $match[1] : null;
    }

    /** Every action under `project.<name>.` is the module's, a malformed one included, so none escapes its switch. */
    public static function ownsAction(string $name, string $action): bool
    {
        return str_starts_with($action, self::ACTION_PREFIX . $name . '.');
    }

    /** An action the module may declare: its own and made of lower-case words. */
    public static function isWellFormedAction(string $name, string $action): bool
    {
        return self::ownsAction($name, $action) && 1 === preg_match(self::ACTION_WORDS, $action);
    }

    public static function ownsRoute(string $name, string $prefix): bool
    {
        return array_any(self::ROUTE_ROOTS, static fn (string $root): bool => self::below($root . '/' . $name, $prefix));
    }

    /** Whether a path lies in the namespace, whichever module it belongs to. */
    public static function ownsPath(string $path): bool
    {
        return array_any(self::ROUTE_ROOTS, static fn (string $root): bool => self::below($root, $path));
    }

    private static function below(string $prefix, string $path): bool
    {
        return $path === $prefix || str_starts_with($path, $prefix . '/');
    }
}
