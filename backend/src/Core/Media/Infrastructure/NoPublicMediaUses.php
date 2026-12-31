<?php

declare(strict_types=1);

namespace App\Core\Media\Infrastructure;

use App\Core\Media\Application\PublicMediaUses;

final class NoPublicMediaUses implements PublicMediaUses
{
    public function revision(): string
    {
        return hash('sha256', '');
    }

    public function at(\DateTimeImmutable $time): array
    {
        return [];
    }
}
