<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

use App\Core\Shared\Module\ModuleRegistry;
use App\Core\Shared\Module\StarterModule;

final class BusinessMailKinds
{
    /**
     * @param list<string> $visible
     *
     * @return array<string,list<string>> module ids in registry order, including historical kinds
     */
    public static function groups(array $visible): array
    {
        $groups = [];

        foreach (ModuleRegistry::all() as $id => $module) {
            $kinds = array_values(array_intersect($module->mailKinds, $visible));

            if ([] !== $kinds) {
                $groups[$id] = $kinds;
            }
        }

        return $groups;
    }

    /** Occasions added by a project keep their flat template names. */
    public static function templateStem(string $occasion): string
    {
        foreach (ModuleRegistry::all() as $module) {
            if (\in_array($occasion, $module->mailKinds, true)) {
                return strtolower($module->context) . '/' . $occasion;
            }
        }

        return $occasion;
    }

    /** @return list<string> */
    public static function filters(): array
    {
        $filters = [];

        foreach (ModuleRegistry::all() as $module) {
            $filters += $module->mailKinds;
        }
        ksort($filters);

        return array_values($filters);
    }

    /**
     * Like the filters, history includes modules that are now inactive.
     *
     * @return array<string, list<string>>
     */
    public static function statusMail(): array
    {
        $mail = [];

        foreach (ModuleRegistry::all() as $module) {
            foreach ($module->statusMail as $permission => $kinds) {
                if (1 !== preg_match('/^mail\.status\.read\.[a-z_]+$/D', $permission) || [] !== array_diff($kinds, $module->mailKinds)) {
                    throw new \LogicException('Invalid status mail declaration for ' . $module->id);
                }
                $mail[$permission] = [...($mail[$permission] ?? []), ...$kinds];
            }
        }

        return $mail;
    }

    /** @return list<string> */
    public static function forScope(string $scope): array
    {
        $mail = self::statusMail();
        $kinds = [];

        foreach (explode(',', $scope) as $permission) {
            if (!isset($mail[$permission])) {
                return [];
            }
            $kinds = [...$kinds, ...$mail[$permission]];
        }

        return $kinds;
    }

    /** New occasions have no stored body until explicitly reviewed. */
    public static function retainsContent(string $occasion): bool
    {
        return array_any(ModuleRegistry::all(), static fn (StarterModule $module): bool => \in_array($occasion, $module->retainedMail, true));
    }
}
