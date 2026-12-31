<?php

declare(strict_types=1);

namespace App\Core\Blog\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProviderInterface;
use App\Core\Blog\Presentation\Api\Resource\BlockTypes;
use App\Core\Content\Application\Blocks\BlockCatalog;

/** The catalog for the block editor (R-32-03): the schema of every registered type, so the forms are generated and the editor holds no per-type field logic.
 * @implements ProviderInterface<BlockTypes> */
final readonly class BlockTypesProvider implements ProviderInterface
{
    public function __construct(private BlockCatalog $catalog)
    {
    }

    public function provide(Operation $operation, array $uriVariables = [], array $context = []): BlockTypes
    {
        return new BlockTypes($this->catalog->schemas());
    }
}
