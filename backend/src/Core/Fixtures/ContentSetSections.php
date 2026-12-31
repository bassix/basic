<?php

declare(strict_types=1);

namespace App\Core\Fixtures;

use App\Core\Shared\Application\ContentSetSection;
use App\Core\Shared\Application\SetContext;
use App\Core\Shared\Application\SetData;
use App\Core\Shared\Module\ModuleCollection;
use App\Core\Shared\Module\ModuleRegistry;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\DependencyInjection\Attribute\AutowireIterator;

/** @phpstan-import-type Entry from ContentSetSection */
final readonly class ContentSetSections
{
    /** @var array<string, ContentSetSection> */
    private array $sections;

    /** @var array<string, class-string<ContentSetSection>> */
    private array $declared;

    /** @param iterable<ContentSetSection> $sections */
    public function __construct(#[AutowireIterator(ContentSetSection::class)] iterable $sections, ?ModuleCollection $modules = null)
    {
        $this->declared = self::declarations($modules);
        $byKey = [];

        foreach ($sections as $section) {
            $key = $section->key();

            if ('' === trim($key) || isset($byKey[$key])) {
                throw new \LogicException('Missing or duplicate content-set section: ' . $key);
            }

            $class = $this->declared[$key] ?? null;

            if (null === $class || !$section instanceof $class) {
                throw new \LogicException('Undeclared content-set handler: ' . $key);
            }
            $byKey[$key] = $section;
        }
        uasort($byKey, static fn (ContentSetSection $a, ContentSetSection $b): int => $a->order() === $b->order() ? strcmp($a->key(), $b->key()) : $a->order() <=> $b->order());

        $this->sections = $byKey;
    }

    /** @return array<string, class-string<ContentSetSection>> */
    public static function declarations(?ModuleCollection $modules = null): array
    {
        $declared = [];

        foreach ($modules?->all() ?? ModuleRegistry::all() as $key => $module) {
            if (null !== $module->contentSetSection) {
                $declared[$key] = $module->contentSetSection;
            }
        }

        return $declared;
    }

    public static function standalone(EntityManagerInterface $entities): self
    {
        $sections = [];

        foreach (self::declarations() as $class) {
            $sections[] = new $class($entities);
        }

        return new self($sections);
    }

    /** @return array<string, string> */
    public function requiredSeeds(): array
    {
        $seeds = [];

        foreach ($this->sections as $section) {
            $seeds += $section::QA_SEEDS;
        }

        return $seeds;
    }

    public function has(string $key): bool
    {
        return isset($this->sections[$key]);
    }

    /**
     * @param array<string, list<Entry>>|null $rows
     *
     * @return array<string, array<string, SetData>>
     */
    public function checkpoints(QaVolumePlan $plan, SetContext $ctx, ?array $rows = null, bool $writing = false): array
    {
        $rows ??= SetContext::ADMISSION === $ctx->phase ? [] : $plan->inventories();
        $checkpoints = [];

        foreach ($this->sections as $key => $section) {
            foreach ($section::prepare($ctx, $rows, $plan->labels(...), $plan->metadata(...), $writing) as $identity => $data) {
                if ('' === trim($identity) || isset($checkpoints[$identity])) {
                    throw new \LogicException('Missing or duplicate checkpoint: ' . $identity);
                }

                if (!$section::accepts($data, $ctx->phase)) {
                    throw new \LogicException('Invalid checkpoint data: ' . $key);
                }
                $checkpoints[$identity] = [$key => $data];
            }
        }

        return $checkpoints;
    }

    /** @param array<string, SetData> $parts */
    public function run(string $operation, array $parts, SetContext $ctx): void
    {
        foreach ($parts as $key => $part) {
            $class = $this->declared[$key] ?? throw new \LogicException('Unknown content-set section: ' . $key);

            if (!$class::accepts($part, $ctx->phase)) {
                throw new \LogicException('Invalid content-set data: ' . $key);
            }
        }

        $sections = 'prune' === $operation ? array_reverse($this->sections) : $this->sections;

        foreach ($sections as $key => $section) {
            if (!isset($parts[$key])) {
                continue;
            }
            $data = $parts[$key];
            match ($operation) {
                'validate' => $section->validate($data, $ctx),
                'load'     => $section->load($data, $ctx),
                'prune'    => $section->prune($data, $ctx),
                default    => throw new \LogicException('Unknown content-set operation.'),
            };
        }
    }
}
