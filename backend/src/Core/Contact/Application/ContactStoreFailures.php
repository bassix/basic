<?php

declare(strict_types=1);

namespace App\Core\Contact\Application;

/** Says of a failure while a request is written whether the same request can succeed in a moment. */
interface ContactStoreFailures
{
    public function isTemporary(\Throwable $failure): bool;
}
