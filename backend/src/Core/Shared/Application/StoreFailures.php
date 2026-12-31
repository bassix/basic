<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

/** Recognises storage errors that escape a repository or the commit of a row. */
interface StoreFailures
{
    public function recognises(\Exception $error): bool;
}
