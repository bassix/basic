<?php

declare(strict_types=1);

namespace App\Core\Site\Infrastructure\Persistence;

use App\Core\Shared\Application\ModuleSettings;
use App\Core\Shared\Application\SiteSetup;
use App\Core\Site\Application\SiteRepository;
use App\Core\Site\Domain\Operator;
use App\Core\Site\Domain\Settings;
use Doctrine\ORM\EntityManagerInterface;

final readonly class DoctrineSiteRepository implements SiteRepository, SiteSetup
{
    /** @var \WeakMap<Settings,array<string,array<string,mixed>>> */
    private \WeakMap $loaded;

    public function __construct(private EntityManagerInterface $em, private ModuleSettings $modules)
    {
        $this->loaded = new \WeakMap();
    }

    public function operator(): ?Operator
    {
        return $this->em->find(Operator::class, 1);
    }

    public function hasSettings(): bool
    {
        return $this->settings(withPreferences: false) instanceof Settings;
    }

    public function settings(bool $fresh = false, bool $withPreferences = true): ?Settings
    {
        $settings = $this->em->find(Settings::class, 1);

        if ($fresh && $settings instanceof Settings) {
            $this->em->refresh($settings);
        }

        if ($withPreferences && $settings instanceof Settings) {
            // A second reader of this managed instance must not discard edits waiting for saveSettings().
            if (!$fresh && isset($this->loaded[$settings]) && $settings->preferences() !== $this->loaded[$settings]) {
                return $settings;
            }
            $values = $this->modules->all($fresh);
            $settings->loadPreferences($values);
            $this->loaded[$settings] = $values;
        }

        return $settings;
    }

    /**
     * A new operator is persisted; an existing row is saved through its loaded entity, changed by the operations of the
     * model, so Doctrine writes only the columns whose value differs.
     */
    public function saveOperator(Operator $operator): void
    {
        if ($operator->isDraft()) {
            throw new \LogicException('A draft operator cannot be stored.');
        }

        if (!$this->em->contains($operator)) {
            if ($this->operator() instanceof Operator) {
                throw new \LogicException('The operator row exists; change the loaded operator instead of persisting another.');
            }
            $this->em->persist($operator);
        }
        $this->em->flush();
    }

    /**
     * The settings are changed in place through their operations on the loaded row, so Doctrine's change tracking writes
     * only the columns of the area that changed: a save of one area never writes another area's columns back.
     */
    public function saveSettings(Settings $settings): void
    {
        $new = $this->em->getUnitOfWork()->isScheduledForInsert($settings);

        if (!$this->em->contains($settings) || (!$new && !isset($this->loaded[$settings]))) {
            throw new \LogicException('Only the stored site settings row can be saved; load it through the repository.');
        }
        $before = $this->loaded[$settings] ?? [];
        $after = $settings->preferences();
        $this->em->getConnection()->transactional(function () use ($before, $after, $new): void {
            foreach ($after as $module => $values) {
                $changed = array_filter($values, static fn (mixed $value, string $key): bool => $value !== ($before[$module][$key] ?? null), ARRAY_FILTER_USE_BOTH);

                if ([] !== $changed) {
                    $this->modules->save($module, $changed, initialize: $new);
                }
            }
            $this->em->flush();
        });

        if ($new) {
            $after = $this->modules->all(true);
            $settings->loadPreferences($after);
        }
        $this->loaded[$settings] = $after;
    }
}
