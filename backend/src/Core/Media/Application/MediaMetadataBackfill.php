<?php

declare(strict_types=1);

namespace App\Core\Media\Application;

interface MediaMetadataBackfill
{
    public function run(): int;
}
