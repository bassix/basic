<?php

declare(strict_types=1);

namespace App\Core\Media\Presentation\Api;

/** The acknowledgement allowed to an operator who may write but may not read media metadata. */
final class MediaAdminProjection
{
    /** @param array<string, mixed> $item
     * @return array<string, mixed> */
    public static function acknowledgement(array $item): array
    {
        return array_intersect_key($item, array_flip(['id', 'version', 'trashed']));
    }
}
