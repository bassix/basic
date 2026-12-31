<?php

declare(strict_types=1);

namespace App\Core\Shared\Domain;

/** Only formerly public addresses; no foreign key, so a deletion leaves its tombstone. */
class PublicAddress
{
    public function __construct(public readonly string $id, public readonly string $scope, public readonly string $locale, public readonly string $path, public readonly string $owner, public readonly ?string $contentId = null)
    {
    }
}
