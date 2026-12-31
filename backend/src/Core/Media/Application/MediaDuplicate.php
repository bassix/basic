<?php

declare(strict_types=1);

namespace App\Core\Media\Application;

final class MediaDuplicate extends \RuntimeException
{
    /** @param array{id: string, filename: ?string, version: int, trashed: bool, canReplace: bool} $candidate */
    public function __construct(public readonly array $candidate)
    {
        parent::__construct('Media duplicate.');
    }
}
