<?php

declare(strict_types=1);

namespace App\Core\Media\Application;

/** The media keys a website may reference publicly: the starter manifest plus the build-out manifest (R-35-08). */
interface MediaKeys
{
    public function declares(string $key): bool;
}
