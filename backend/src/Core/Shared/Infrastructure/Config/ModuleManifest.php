<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure\Config;

use App\Core\Shared\Application\ModuleSchema;
use App\Core\Shared\Application\ModuleService;
use App\Core\Shared\Application\ProjectNamespace;
use App\Core\Shared\Application\ProjectRetention;
use App\Core\Shared\Module\ModuleRegistry;
use Symfony\Component\Yaml\Yaml;

/**
 * Deploy-time data; unknown overrides fail before the container can boot.
 *
 * @phpstan-import-type Declaration from ModuleService
 *
 * @phpstan-type ModuleDefinition array{
 *     services?: array<string, Declaration>,
 *     context: string,
 *     core: bool,
 *     kind: 'platform'|'optional',
 *     requires: list<string>,
 *     default: bool,
 *     available: bool,
 *     actions: list<string>,
 *     always_actions: list<string>,
 *     always_actions_requires: ?string,
 *     routes: list<string>,
 *     exempt: list<array{
 *         pattern: string,
 *         methods: list<string>,
 *     }>,
 *     messages: list<class-string>,
 *     scheduler_tasks: list<class-string>,
 *     fragment?: array{provider: list<string>, personal_data: bool, probe: class-string<ProjectRetention>},
 *     settings?: array<string,list<mixed>>,
 *     public_route?: string,
 *     retention_tasks?: list<class-string>,
 * }
 */
final class ModuleManifest
{
    private const string ID = '/^[a-z][a-z0-9_]{0,31}$/D';

    private const string KEY_FORMAT = 'APP_MODULES_AVAILABLE must be a comma-separated list of module ids (lowercase letters, digits, underscores).';

    private const string KEY_DEFAULT_ON = 'APP_MODULES_AVAILABLE: "%s" is on by default here; the key never switches a module on.';

    private const string KEY_UNKNOWN = 'APP_MODULES_AVAILABLE: "%s" is not a starter module; project modules go in config/project/modules.yaml.';

    private const string KEY_AVAILABLE = 'APP_MODULES_AVAILABLE: "%s" is already available; a build-out decides that in config/project/modules.yaml.';

    private const string PROJECT_CONTEXT = '/^[A-Z][A-Za-z0-9]*$/D';

    /** What a build-out may say about a module of its own; `core` is not among them. */
    private const array PROJECT_KEYS = ['context', 'kind', 'requires', 'default', 'available', 'actions', 'routes', 'scheduler_tasks', 'messages', 'privacy', 'services', 'provider', 'personal_data', 'retained_probe', 'settings', 'public_route'];

    /** The exceptions that serve privacy duties (R-42-07): reserved to starter modules. */
    private const array PROJECT_EXCEPTIONS = ['always_actions', 'always_actions_requires', 'exempt'];

    /**
     * The sources apply in this order: the starter manifest, the project file, the installation override.
     *
     * With $starterPinned the project file keeps its project modules but leaves the starter modules as the starter
     * manifest defines them (`available`, `default` and `services`); the Kernel asks for it in the test environment only (Kernel::modules()), so
     * a build-out that switches a starter module off does not turn the starter's own tests red (#2111). The project
     * file is still validated, and the installation override still wins.
     *
     * @return array<string, ModuleDefinition>
     */
    public static function load(string $manifest, string $override, ?string $installationOverride = null, bool $starterPinned = false, string $available = ''): array
    {
        if (null !== $installationOverride && '' !== $installationOverride
            && (!str_starts_with($installationOverride, '/') || !is_file($installationOverride) || !is_readable($installationOverride))) {
            throw new \InvalidArgumentException('APP_MODULES_OVERRIDE must name a readable file at an absolute path.');
        }
        $data = Yaml::parseFile($manifest, Yaml::PARSE_CONSTANT);
        $modules = $data['modules'] ?? null;

        if (!\is_array($modules) || [] === $modules) {
            throw new \InvalidArgumentException('The module manifest must contain modules.');
        }
        $result = [];

        foreach ($modules as $id => $entry) {
            if (!\is_string($id)) {
                throw new \InvalidArgumentException('Invalid module manifest entry.');
            }
            $result[$id] = self::starterEntry($id, $entry);
        }
        $named = self::available($result, $available);

        $starter = $result;

        // Before the project file, so that a build-out's own `available: false` always stays.
        foreach ($named as $id) {
            $result[$id] = [...$result[$id], 'available' => true];
        }

        foreach (['project' => $override, 'installation' => $installationOverride] as $name => $source) {
            if (null === $source || '' === $source) {
                continue;
            }
            $result = self::applyOverride($result, $source, 'project' === $name);

            if ($starterPinned && 'project' === $name) {
                $result = array_replace($result, $starter);
            }
        }

        foreach ($named as $id) {
            if ($result[$id]['default']) {
                throw new \InvalidArgumentException(\sprintf(self::KEY_DEFAULT_ON, $id));
            }
        }

        $visited = [];
        $owners = [];

        foreach ($result as $id => $module) {
            if (isset($module['fragment']) && $module['default']) {
                throw new \InvalidArgumentException("A module with a privacy fragment requires explicit activation: $id.");
            }
            self::validateDependencies($id, $result, $visited);

            foreach ([...$module['scheduler_tasks'], ...($module['retention_tasks'] ?? []), ...$module['messages']] as $job) {
                if (isset($owners[$job])) {
                    throw new \InvalidArgumentException("Multiple owners for $job: $owners[$job] and $id.");
                }
                $owners[$job] = $id;
            }
        }

        return $result;
    }

    /**
     * The manifest and the project permission file name the same actions of a project module, so switching it off
     * withdraws every one of them (R-42-02).
     *
     * @param array<string, ModuleDefinition> $modules
     * @param list<string>                    $granted the actions the project permission file gives to any profile
     */
    public static function assertGranted(array $modules, array $granted): void
    {
        foreach ($modules as $id => $module) {
            $name = ProjectNamespace::nameOf($id);

            if (null === $name) {
                continue;
            }
            $own = array_filter($granted, static fn (string $action): bool => ProjectNamespace::ownsAction($name, $action));

            if ([] !== array_diff($module['actions'], $own) || [] !== array_diff($own, $module['actions'])) {
                throw new \InvalidArgumentException('The actions of a project module and its grants in the project permission file differ.');
            }
        }
    }

    /**
     * @param array<string, ModuleDefinition> $modules
     * @param array<string, bool>             $visited false while on the current path, true once validated
     */
    private static function validateDependencies(string $id, array $modules, array &$visited): void
    {
        if (isset($visited[$id])) {
            if (!$visited[$id]) {
                throw new \InvalidArgumentException("Module dependency cycle at $id.");
            }

            return;
        }
        $visited[$id] = false;

        foreach ($modules[$id]['requires'] as $required) {
            if (!isset($modules[$required])) {
                throw new \InvalidArgumentException("Module $id requires unknown module $required.");
            }

            if ($modules[$id]['core'] && !$modules[$required]['core']) {
                throw new \InvalidArgumentException("The platform module $id requires optional module $required.");
            }
            self::validateDependencies($required, $modules, $visited);
        }
        $visited[$id] = true;
    }

    /**
     * The ids of APP_MODULES_AVAILABLE (comma-separated, blanks around an id ignored; empty names nothing). It can name
     * only a module that the starter manifest itself withholds (`available: false`); what a build-out declares in
     * config/project/modules.yaml, including its own `available: false`, is never overridden from the host.
     *
     * @param array<string, ModuleDefinition> $starter
     *
     * @return list<string>
     */
    private static function available(array $starter, string $list): array
    {
        if ('' === trim($list)) {
            return [];
        }
        $ids = [];

        foreach (explode(',', $list) as $raw) {
            $id = trim($raw);

            if (1 !== preg_match(self::ID, $id)) {
                throw new \InvalidArgumentException(self::KEY_FORMAT);
            }

            if (!isset($starter[$id])) {
                throw new \InvalidArgumentException(\sprintf(self::KEY_UNKNOWN, $id));
            }

            if ($starter[$id]['available']) {
                throw new \InvalidArgumentException(\sprintf(self::KEY_AVAILABLE, $id));
            }
            $ids[$id] = $id;
        }

        return array_values($ids);
    }

    /**
     * The other half of R-42-13: a starter module with an id, an action or a route in the namespace of project modules
     * would collide with a module that a build-out already runs.
     *
     * @return ModuleDefinition
     */
    private static function starterEntry(string $id, mixed $entry): array
    {
        $module = ModuleRegistry::all()[$id] ?? null;

        if (null !== $module) {
            if (!\is_array($entry) || [] !== array_diff(array_keys($entry), ['available', 'default', 'services'])) {
                throw new \InvalidArgumentException("Only availability, default and services belong in the starter file for $id.");
            }
            $entry += $module->manifest();
        }
        $definition = self::entry($id, $entry, null !== $module?->privacy);

        if (ProjectNamespace::reserves($id) || array_any($definition['actions'], ProjectNamespace::reservesAction(...))
            || array_any($definition['routes'], ProjectNamespace::ownsPath(...))) {
            throw new \InvalidArgumentException('A starter module claims nothing in the namespace of project modules.');
        }

        return $definition;
    }

    /** @return ModuleDefinition */
    private static function entry(string $id, mixed $entry, bool $hasPrivacy): array
    {
        if (1 !== preg_match(self::ID, $id) || !\is_array($entry)
            || !\is_string($entry['context'] ?? null) || !\is_bool($entry['default'] ?? null)
            || (array_key_exists('available', $entry) && !\is_bool($entry['available']))
        ) {
            throw new \InvalidArgumentException('Invalid module manifest entry.');
        }
        // Read the previous spelling for one minor. Never let a conflicting alias weaken a platform module.
        $kind = array_key_exists('kind', $entry) ? $entry['kind'] : match ($entry['core'] ?? null) {
            true    => 'platform',
            false   => 'optional',
            default => null,
        };

        if (!\in_array($kind, ['platform', 'optional'], true)) {
            throw new \InvalidArgumentException("Invalid module kind for $id.");
        }

        if (array_key_exists('core', $entry) && $entry['core'] !== ('platform' === $kind)) {
            throw new \InvalidArgumentException("Conflicting core and kind for $id.");
        }

        if ('platform' === $kind && (!$entry['default'] || !($entry['available'] ?? true))) {
            throw new \InvalidArgumentException("The platform module $id must be available and active by default.");
        }
        $dependencies = self::strings(array_key_exists('requires', $entry) ? $entry['requires'] : []);
        $groups = $entry['actions'] ?? null;

        if (!\is_array($groups) || !array_is_list($groups)) {
            throw new \InvalidArgumentException('Invalid module actions.');
        }
        $actions = [];

        foreach ($groups as $group) {
            $actions = [...$actions, ...self::strings($group)];
        }
        $always = self::strings($entry['always_actions'] ?? []);

        if ([] !== array_diff($always, $actions)) {
            throw new \InvalidArgumentException('Always-available actions must belong to the module.');
        }
        $requires = $entry['always_actions_requires'] ?? null;

        if (null !== $requires && (!\is_string($requires) || !\in_array($requires, $always, true))) {
            throw new \InvalidArgumentException('The required action must be an always-available module action.');
        }

        return [
            ...(array_key_exists('services', $entry) ? ['services' => ModuleService::declarations($id, $entry['services'], $hasPrivacy)] : []),
            'context'                 => $entry['context'],
            'core'                    => 'platform' === $kind,
            'kind'                    => $kind,
            'requires'                => array_values(array_unique($dependencies)),
            'default'                 => $entry['default'],
            'available'               => $entry['available'] ?? true,
            'actions'                 => $actions,
            'always_actions'          => $always,
            'always_actions_requires' => $requires,
            'routes'                  => self::routes($entry['routes'] ?? null),
            'exempt'                  => self::exemptions($entry['exempt'] ?? []),
            'messages'                => self::jobs($entry['messages'] ?? []),
            'scheduler_tasks'         => self::jobs($entry['scheduler_tasks'] ?? []),
            ...(isset($entry['retention_tasks']) ? ['retention_tasks' => self::jobs($entry['retention_tasks'])] : []),
        ];
    }

    /** @return ModuleDefinition */
    private static function projectEntry(string $id, mixed $values): array
    {
        $name = ProjectNamespace::nameOf($id);

        if (\is_array($values) && [] !== array_intersect(array_keys($values), self::PROJECT_EXCEPTIONS)) {
            throw new \InvalidArgumentException('A project module keeps no action and no route while it is off.');
        }

        if (null === $name || !\is_array($values) || [] !== array_diff(array_keys($values), self::PROJECT_KEYS)) {
            throw new \InvalidArgumentException('Invalid project module entry.');
        }

        $privacy = $values['privacy'] ?? null;
        $hosts = self::strings(array_key_exists('provider', $values) ? $values['provider'] : []);

        if (!in_array($privacy, ['none', 'fragment'], true)
            || (array_key_exists('personal_data', $values) && !is_bool($values['personal_data']))
            || ('none' === $privacy && ([] !== $hosts || ($values['personal_data'] ?? false) || array_key_exists('retained_probe', $values)))) {
            throw new \InvalidArgumentException("Declare privacy: none or privacy: fragment for $id. Personal data and providers require a fragment.");
        }

        foreach ($hosts as $host) {
            if (strlen($host) > 253 || !str_contains($host, '.') || str_ends_with($host, '.')
                || false === filter_var($host, FILTER_VALIDATE_DOMAIN, FILTER_FLAG_HOSTNAME)
                || false !== filter_var($host, FILTER_VALIDATE_IP)) {
                throw new \InvalidArgumentException("Invalid provider host name for $id.");
            }
        }
        $context = $values['context'] ?? null;

        if (!\is_string($context) || 1 !== preg_match(self::PROJECT_CONTEXT, $context)) {
            throw new \InvalidArgumentException('The context of a project module names its folder under src/Project.');
        }

        // Expand the generated descriptor's service names before the shared declaration checks.
        if (is_array($values['services'] ?? null) && array_is_list($values['services'])) {
            $names = self::strings($values['services']);

            if (array_unique($names) !== $names) {
                throw new \InvalidArgumentException("Duplicate service ids for $id.");
            }
            $values['services'] = array_fill_keys($names, ['kind' => 'external', 'provider' => 'own', 'required' => false]);
        }

        $definition = self::entry($id, ['default' => false, ...$values, 'core' => false, 'actions' => [$values['actions'] ?? null]], 'fragment' === $privacy);

        if ('fragment' === $privacy) {
            if ([] === $hosts && in_array('third_party', array_column($definition['services'] ?? [], 'provider'), true)) {
                throw new \InvalidArgumentException("A third party service requires a provider host for $id.");
            }
            $probe = $values['retained_probe'] ?? null;

            if (!is_string($probe) || !is_a($probe, ProjectRetention::class, true)) {
                throw new \InvalidArgumentException("A privacy fragment requires a retained_probe implementing ProjectRetention for $id.");
            }
            $definition['fragment'] = ['provider' => array_values(array_unique($hosts)), 'personal_data' => $values['personal_data'] ?? false, 'probe' => $probe];
        }
        $foreignActions = array_filter($definition['actions'], static fn (string $action): bool => !ProjectNamespace::isWellFormedAction($name, $action));
        $foreignRoutes = array_filter($definition['routes'], static fn (string $route): bool => !ProjectNamespace::ownsRoute($name, $route));

        if ([] !== $foreignActions || [] !== $foreignRoutes) {
            throw new \InvalidArgumentException('The actions and routes of a project module stay in its own namespace.');
        }

        if (array_key_exists('settings', $values)) {
            $fields = $values['settings'];

            if (!is_array($fields) || !in_array("/api/admin/project/$name", $definition['routes'], true)
                || [] !== array_diff(["project.$name.read", "project.$name.write"], $definition['actions'])) {
                throw new \InvalidArgumentException("Missing settings schema, route or actions for $id.");
            }
            // Never resolve container parameters from project data, including enum choices.
            array_walk_recursive($fields, static function (mixed $value): void {
                if (is_string($value) && str_contains($value, '%')) {
                    throw new \InvalidArgumentException('Project settings must be literal values.');
                }
            });
            ModuleSchema::validate($id, $fields);
            $definition['settings'] = $fields;
        }

        if (array_key_exists('public_route', $values)) {
            $key = $values['public_route'];

            if (!is_string($key) || 'bool' !== ($definition['settings'][$key][0] ?? null)
                || !in_array("/api/project/$name", $definition['routes'], true)) {
                throw new \InvalidArgumentException("Missing public availability flag or route for $id.");
            }
            $definition['public_route'] = $key;
        }

        return $definition;
    }

    /** @return list<string> */
    private static function routes(mixed $value): array
    {
        $routes = self::strings($value);

        foreach ($routes as $route) {
            if (!str_starts_with($route, '/') || '/' === $route || str_ends_with($route, '/')) {
                throw new \InvalidArgumentException('Invalid module route prefix.');
            }
        }

        return $routes;
    }

    /** @return list<array{pattern: string, methods: list<string>}> */
    private static function exemptions(mixed $exempt): array
    {
        if (!\is_array($exempt) || !array_is_list($exempt)) {
            throw new \InvalidArgumentException('Module exemptions must be a list.');
        }
        $exemptions = [];

        foreach ($exempt as $exception) {
            if (!\is_array($exception) || [] !== array_diff(array_keys($exception), ['pattern', 'methods'])
                || !\is_string($exception['pattern'] ?? null) || false === @preg_match($exception['pattern'], '')) {
                throw new \InvalidArgumentException('Invalid module exemption pattern.');
            }
            $methods = self::strings($exception['methods'] ?? null);

            if ([] === $methods || [] !== array_diff($methods, ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'])) {
                throw new \InvalidArgumentException('Invalid module exemption methods.');
            }
            $exemptions[] = ['pattern' => $exception['pattern'], 'methods' => $methods];
        }

        return $exemptions;
    }

    /** @return list<class-string> */
    private static function jobs(mixed $value): array
    {
        $tasks = [];

        foreach (self::strings($value) as $task) {
            if (!class_exists($task)) {
                throw new \InvalidArgumentException("Unknown module job: $task.");
            }
            $tasks[] = $task;
        }

        return $tasks;
    }

    /**
     * @param array<string, ModuleDefinition> $result
     *
     * @return array<string, ModuleDefinition>
     */
    private static function applyOverride(array $result, string $source, bool $projectFile): array
    {
        $project = is_file($source) ? Yaml::parseFile($source) : [];

        if (null !== $project && (!\is_array($project) || [] !== array_diff(array_keys($project), ['modules']))) {
            throw new \InvalidArgumentException('Invalid project modules file.');
        }
        $overrides = \is_array($project) && array_key_exists('modules', $project) ? $project['modules'] : [];

        if (!\is_array($overrides)) {
            throw new \InvalidArgumentException('Invalid project modules.');
        }

        foreach ($overrides as $id => $values) {
            if (!$projectFile && \is_array($values) && array_key_exists('services', $values)) {
                throw new \InvalidArgumentException('Installation overrides cannot declare services.');
            }

            if (\is_string($id) && !isset($result[$id]) && ProjectNamespace::reserves($id)) {
                $result[$id] = self::projectEntry($id, $values);

                continue;
            }

            if (!isset($result[$id]) || !\is_array($values)) {
                throw new \InvalidArgumentException('Unknown module override.');
            }

            foreach ($values as $key => $value) {
                if ('services' === $key) {
                    $added = ModuleService::declarations($id, $value, isset(ModuleRegistry::all()[$id]->privacy), true);
                    $existing = $result[$id]['services'] ?? [];

                    foreach (array_keys($added) as $name) {
                        if (isset($existing[$name])) {
                            throw new \InvalidArgumentException("Service $id.$name is already declared.");
                        }
                    }
                    $result[$id]['services'] = $existing + $added;

                    continue;
                }

                if (!\in_array($key, ['available', 'default'], true) || !\is_bool($value) || ($result[$id]['core'] && !$value)) {
                    throw new \InvalidArgumentException('Invalid module override.');
                }
                $result[$id][$key] = $value;
            }
        }

        return $result;
    }

    /** @return list<string> */
    private static function strings(mixed $value): array
    {
        if (!\is_array($value) || !array_is_list($value)) {
            throw new \InvalidArgumentException('Module lists must be lists.');
        }

        foreach ($value as $item) {
            if (!\is_string($item) || '' === $item) {
                throw new \InvalidArgumentException('Module lists must contain non-empty strings.');
            }
        }

        return $value;
    }
}
