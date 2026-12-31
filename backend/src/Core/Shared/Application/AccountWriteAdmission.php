<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

interface AccountWriteAdmission
{
    /** Charge the signed-in account before parsing input and return its id. */
    public function admit(): string;
}
