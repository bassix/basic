<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

use Symfony\Component\DependencyInjection\Attribute\AutoconfigureTag;

/** A module may have a narrower public offer than its switch alone indicates. */
#[AutoconfigureTag]
interface PrivacyOffer
{
    /** Null leaves this module to the ordinary switch. */
    public function offered(string $module): ?bool;
}
