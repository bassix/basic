<?php

declare(strict_types=1);

namespace App\Core\Identity\Infrastructure;

use App\Core\Identity\Application\PermissionCatalog;
use App\Core\Identity\Domain\Profile;
use App\Core\Shared\Module\ModuleRegistry;
use Symfony\Component\DependencyInjection\Attribute\AsDecorator;
use Symfony\Component\Yaml\Yaml;

/** Projects add new actions to fixed profiles; starter grants cannot be widened. */
#[AsDecorator(decorates: PermissionCatalog::class, priority: 10)]
final readonly class ProjectPermissionCatalog implements PermissionCatalog
{
    /** @param array<string, list<string>> $projectProfiles */
    public function __construct(private PermissionCatalog $inner, private array $projectProfiles)
    {
    }

    /** @return array<string, list<string>> */
    public static function load(string $file): array
    {
        $data = is_file($file) ? Yaml::parseFile($file) : [];

        if (null !== $data && (!\is_array($data) || [] !== array_diff(array_keys($data), ['profiles']))) {
            throw new \InvalidArgumentException('Invalid project permission file.');
        }
        $profiles = \is_array($data) && array_key_exists('profiles', $data) ? $data['profiles'] : [];

        if (!\is_array($profiles)) {
            throw new \InvalidArgumentException('Invalid project permission profiles.');
        }
        $result = [];

        foreach ($profiles as $name => $actions) {
            $profile = match ($name) {
                'admin'     => Profile::Admin,
                'editorial' => Profile::Editorial,
                'contact'   => Profile::Contact,
                'customer'  => Profile::Customer,
                default     => throw new \InvalidArgumentException('Unknown project permission profile.'),
            };

            if (!\is_array($actions) || !array_is_list($actions)) {
                throw new \InvalidArgumentException('Project actions must be a list.');
            }

            foreach ($actions as $action) {
                if (!\is_string($action) || 1 !== preg_match('/^[a-z][a-z0-9_.-]{0,127}$/D', $action)) {
                    throw new \InvalidArgumentException('Project permissions may only add new actions.');
                }

                foreach (ModuleRegistry::all() as $module) {
                    // Reserve the bare namespace as well as every action below it.
                    if ($module->ownsAction($action . '.')) {
                        throw new \InvalidArgumentException("Starter action namespace reserved in $file: $action.");
                    }
                }
            }
            $result[$profile->value] = $actions;
        }

        return $result;
    }

    public function actionsFor(Profile|string ...$profiles): array
    {
        $actions = $this->inner->actionsFor(...$profiles);

        foreach ($profiles as $profile) {
            $name = (\is_string($profile) ? Profile::fromName($profile) : $profile)->value;
            $actions = [...$actions, ...($this->projectProfiles[$name] ?? [])];
        }
        $actions = array_values(array_unique($actions));
        sort($actions);

        return $actions;
    }
}
