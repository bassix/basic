<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Core\Content\Application\Blocks\AbstractBlockType;
use App\Core\Content\Domain\BlockField;

/** A build-out type exercising HTTPS-only fields through the catalog, API and set loader. */
final class ExternalLinkBlockType extends AbstractBlockType
{
    public function name(): string
    {
        return 'x-external';
    }

    public function fields(): array
    {
        return [
            BlockField::link('source', required: true, external: true),
            BlockField::link('optional', external: true),
            BlockField::items('sources', 3, [BlockField::link('href', required: true, external: true)], translated: false),
        ];
    }
}
