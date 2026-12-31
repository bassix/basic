<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

use App\Core\Shared\Module\ModuleRegistry;
use Psr\Log\LoggerInterface;

/** Published Shared contract for HTTP, workers and effective permission catalogues. */
final readonly class ModuleGate
{
    /** Request attribute of the HTTP gate: what kept it from checking the module of this request (#3100). */
    public const string UNCHECKED = 'module_gate_unchecked';

    /** @param array<string, array{context: string, core: bool, kind: 'platform'|'optional', requires: list<string>, default: bool, available: bool, actions: list<string>, always_actions: list<string>, always_actions_requires: ?string, routes: list<string>, exempt: list<array{pattern: string, methods: list<string>}>, scheduler_tasks: list<class-string>, fragment?: array{provider: list<string>, probe: class-string<ProjectRetention>}, retention_tasks?: list<class-string>, messages: list<class-string>}> $definitions */
    public function __construct(
        private array $definitions,
        private ModuleStates $states,
        private LoggerInterface $securityLogger,
        private string $contentModel = 'v4',
        private ?ModulePrivacy $privacy = null,
        private ?Transaction $transaction = null,
        private ?ProjectPrivacy $projects = null,
    ) {
    }

    public function isActive(string $id): bool
    {
        $module = $this->definitions[$id] ?? throw new \InvalidArgumentException('Unknown module.');

        if (!$this->supportsContentModel($id)) {
            return false;
        }

        $chosen = $this->states->active($id) ?? $module['default'];

        if ($chosen && isset($module['fragment']) && true !== $this->projects?->hasDisclosure($id)) {
            return false;
        }

        return $module['core'] || ($module['available'] && $chosen && null === $this->inactiveRequirement($id));
    }

    /** The installation's choice, fixed when the container is built: a module that is not available can never be switched on. */
    public function isAvailable(string $id): bool
    {
        return ($this->definitions[$id] ?? throw new \InvalidArgumentException('Unknown module.'))['available'];
    }

    /** @return list<array{id: string, core: bool, available: bool, active: bool, default: bool, origin: 'project'|'starter', kind: 'platform'|'optional', requires: list<string>, usedBy: list<string>}> */
    public function all(): array
    {
        $usedBy = [];

        foreach ($this->definitions as $id => $module) {
            foreach ($module['requires'] as $required) {
                $usedBy[$required][] = $id;
            }
        }
        $result = [];

        foreach ($this->definitions as $id => $module) {
            $result[] = [
                'id'        => $id,
                'core'      => $module['core'],
                'available' => $module['available'],
                'active'    => $this->isActive($id),
                'default'   => $module['default'],
                'origin'    => ProjectNamespace::reserves($id) ? 'project' : 'starter',
                'kind'      => $module['kind'],
                'requires'  => $module['requires'],
                'usedBy'    => $usedBy[$id] ?? [],
            ];
        }

        return $result;
    }

    /** @return list<string> */
    public function activeIds(): array
    {
        return array_values(array_filter(array_keys($this->definitions), $this->isActive(...)));
    }

    /**
     * Reuse the effective public snapshot in registry order.
     *
     * @param list<string> $active
     *
     * @return list<array{id: string, state: 'on'|'off'|'unavailable', prerequisite?: string}>
     */
    public function presentation(array $active): array
    {
        $rows = [];

        foreach (ModuleRegistry::all() as $id => $module) {
            // An optional module without a place on the website has no line on the starter page either.
            if ('optional' === $module->kind && false === $module->public) {
                continue;
            }
            $definition = $this->definitions[$id] ?? null;
            $row = ['id' => $id, 'state' => 'unavailable'];

            if (null !== $definition && $definition['available'] && $this->supportsContentModel($id)) {
                $required = array_find($definition['requires'], static fn (string $name): bool => !\in_array($name, $active, true));

                if (null !== $required) {
                    $row['prerequisite'] = $required;
                } else {
                    $row['state'] = \in_array($id, $active, true) ? 'on' : 'off';
                }
            }
            $rows[] = $row;
        }

        return $rows;
    }

    public function change(string $id, bool $active, string $actor = '', bool $cascade = false): void
    {
        $module = $this->definitions[$id] ?? null;

        if (null === $module || !$module['available']) {
            throw new \OutOfBoundsException('Unknown module.');
        }

        if ($module['core']) {
            throw new Rejected(Rejection::ModuleCore);
        }

        if ($active) {
            if (isset($module['fragment'])) {
                ($this->projects ?? throw new Rejected(Rejection::ModuleDisclosureRequired))->requireDisclosure($id);
            }
            $this->privacy?->requireDisclosure($id);

            if (!$this->supportsContentModel($id)) {
                throw new Rejected(Rejection::ModuleContentModelV4Required);
            }
            $required = $this->inactiveRequirement($id);

            if (null !== $required) {
                throw new Rejected(Rejection::ModuleRequired, requiredModule: $required);
            }
        }

        $save = function () use ($id, $active, $actor, $cascade): void {
            $dependants = $active ? [] : $this->activeDependants($id);

            if ([] !== $dependants && !$cascade) {
                throw new Rejected(Rejection::ModuleActiveDependants, members: ['dependants' => $dependants]);
            }

            if ([] !== $dependants && !$this->transaction instanceof Transaction) {
                throw new \LogicException('Cascading a module switch requires a transaction.');
            }

            foreach ([$id, ...$dependants] as $choice) {
                // An explicit choice equal to today's default must survive a later default change.
                if ($this->states->active($choice) === $active) {
                    continue;
                }
                $this->states->save($choice, $active);
                $log = function () use ($choice, $active, $actor, $id): void {
                    $this->securityLogger->info('Module state changed.', ['event' => 'module_state_changed', 'module' => $choice, 'active' => $active, 'actor' => $actor, ...($choice === $id ? [] : ['cascadeFrom' => $id])]);
                };

                if ($this->transaction instanceof Transaction) {
                    $this->transaction->afterCommit($log);
                } else {
                    $log();
                }
            }
        };

        if ($this->transaction instanceof Transaction) {
            $this->transaction->runWriting($save);
        } else {
            $save();
        }
    }

    public function allowsJob(string $class): bool
    {
        return null === $this->inactiveJobOwner($class);
    }

    public function inactiveJobOwner(string $class): ?string
    {
        foreach ($this->definitions as $id => $definition) {
            // Retention tasks have an owner for validation but never depend on its active state.
            if (\in_array($class, $definition['scheduler_tasks'], true) || \in_array($class, $definition['messages'], true)) {
                return $this->isActive($id) ? null : $id;
            }
        }

        return null;
    }

    public function allowsPath(string $path, string $method = 'GET'): bool
    {
        $path = rawurldecode($path);

        foreach ($this->definitions as $id => $module) {
            foreach ($module['exempt'] as $exception) {
                if (\in_array($method, $exception['methods'], true) && 1 === preg_match($exception['pattern'], $path)) {
                    // Exempt only this module's gate; another module may still own the path.
                    continue 2;
                }
            }

            foreach ($module['routes'] as $prefix) {
                if (($path === $prefix || str_starts_with($path, $prefix . '/')) && !$this->isActive($id)) {
                    return false;
                }
            }
        }

        return true;
    }

    /** @param list<string> $actions
     * @return list<string>
     */
    public function filterActions(array $actions): array
    {
        foreach ($this->definitions as $id => $module) {
            if (!$this->isActive($id)) {
                // Privacy exceptions preserve existing grants only for holders of the required action.
                $always = null === $module['always_actions_requires'] || \in_array($module['always_actions_requires'], $actions, true) ? $module['always_actions'] : [];
                $actions = array_values(array_diff($actions, array_diff($module['actions'], $always)));
                $actions = $this->withoutNamespaceOf($id, $actions);
            }
        }

        return $actions;
    }

    private function supportsContentModel(string $id): bool
    {
        $models = ModuleRegistry::all()[$id]->contentModels ?? null;

        return null === $models || \in_array($this->contentModel, $models, true);
    }

    /**
     * Collect the whole active graph before any write can hide a descendant.
     *
     * @return list<string>
     */
    private function activeDependants(string $id): array
    {
        $queue = [$id];

        for ($i = 0; isset($queue[$i]); ++$i) {
            foreach ($this->definitions as $candidate => $definition) {
                if (\in_array($queue[$i], $definition['requires'], true) && !\in_array($candidate, $queue, true) && $this->isActive($candidate)) {
                    $queue[] = $candidate;
                }
            }
        }

        return array_slice($queue, 1);
    }

    private function inactiveRequirement(string $id): ?string
    {
        return array_find($this->definitions[$id]['requires'], fn (string $required): bool => !$this->isActive($required));
    }

    /**
     * After withdrawing explicit actions, preserve shared grants (Blog also serves Pages) and privacy exceptions.
     *
     * @param list<string> $actions
     *
     * @return list<string>
     */
    private function withoutNamespaceOf(string $id, array $actions): array
    {
        $name = ProjectNamespace::nameOf($id);

        if (null !== $name) {
            return array_values(array_filter($actions, static fn (string $action): bool => !ProjectNamespace::ownsAction($name, $action)));
        }
        $starter = ModuleRegistry::all()[$id] ?? null;

        if (null === $starter) {
            return $actions;
        }
        $declared = array_merge(...array_values($starter->grants));

        return array_values(array_filter($actions, static fn (string $action): bool => !$starter->ownsAction($action) || \in_array($action, $declared, true)));
    }
}
