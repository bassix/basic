<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

/** Internal reference protection, never an admin settings DTO. */
interface ShareImageSetting
{
    public function key(): ?string;
}
