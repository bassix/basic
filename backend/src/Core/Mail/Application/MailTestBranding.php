<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

use App\Core\Shared\Application\BrandingSnapshot;

interface MailTestBranding
{
    public function snapshot(): BrandingSnapshot;
}
