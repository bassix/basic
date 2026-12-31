<?php

declare(strict_types=1);

namespace App\Core\Content\Application\Blocks;

use App\Core\Content\Domain\BlockField;
use Symfony\Component\DependencyInjection\Attribute\AutowireIterator;

/**
 * The registered block types by name. A core type (namespace `App\Core\`) has a plain name; every other type is a
 * build-out type and must be named `x-<name>`, so a project can never shadow or rename a core type (R-32-04). A wrong or
 * duplicate name stops the container, not a request.
 */
final class BlockCatalog
{
    /** @var array<string, BlockType> */
    private array $types = [];

    /** @param iterable<BlockType> $registered */
    public function __construct(#[AutowireIterator('app.block_type')] iterable $registered)
    {
        foreach ($registered as $type) {
            $core = str_starts_with($type::class, 'App\Core\\');
            $name = $type->name();

            if (1 !== preg_match($core ? '/^[a-z][A-Za-z0-9]{0,31}$/D' : '/^x-[a-z0-9]+(?:-[a-z0-9]+)*$/D', $name) || \strlen($name) > 48 || isset($this->types[$name]) || $type->version() < 1) {
                throw new \LogicException(\sprintf('Invalid or duplicate block type "%s" (%s).', $name, $type::class));
            }
            $this->types[$name] = $type;
        }
    }

    public function get(string $name): ?BlockType
    {
        return $this->types[$name] ?? null;
    }

    /** The catalog as the editor reads it (R-32-03): name, schema version and the typed fields of every type.
     * @return list<array{name: string, version: int, project: bool, fields: list<array<string, mixed>>}> */
    public function schemas(): array
    {
        return array_values(array_map(static fn (BlockType $type): array => [
            'name'    => $type->name(),
            'version' => $type->version(),
            'project' => str_starts_with($type->name(), 'x-'),
            'fields'  => array_map(static fn (BlockField $field): array => $field->schema(), $type->fields()),
        ], $this->types));
    }

    /** @return array<string, BlockType> */
    public function all(): array
    {
        return $this->types;
    }
}
