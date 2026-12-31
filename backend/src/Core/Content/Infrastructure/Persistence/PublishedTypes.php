<?php

declare(strict_types=1);

namespace App\Core\Content\Infrastructure\Persistence;

use App\Core\Shared\Module\ModuleRegistry;
use Symfony\Component\DependencyInjection\Attribute\Autowire;

/** Inline the module predicate in existing reads: menu/discovery query budgets stay unchanged. */
final readonly class PublishedTypes
{
    /** @param array<string,array<string,mixed>> $definitions */
    public function __construct(#[Autowire('%app.modules%')] private array $definitions)
    {
    }

    public function sql(string $alias = 'p'): string
    {
        $enabled = $this->module(ModuleRegistry::BLOG);

        return "($alias.type = 'page' OR ($enabled AND $alias.type IN ('post', 'listing')))";
    }

    /** Fixed module ids from the manifest, never request input. */
    public function module(string $id): string
    {
        $definition = $this->definitions[$id] ?? null;

        if (null === $definition || true !== $definition['available']) {
            return 'FALSE';
        }
        $default = true === $definition['default'] ? 'TRUE' : 'FALSE';

        return "COALESCE((SELECT active FROM module_state WHERE module_id = '" . $id . "'), " . $default . ')';
    }
}
