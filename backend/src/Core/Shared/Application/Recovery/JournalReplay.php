<?php

declare(strict_types=1);

namespace App\Core\Shared\Application\Recovery;

interface JournalReplay
{
    public function __invoke(string $path): int;

    /** Check the entire file before publication. Contact operations may still need an outcome. */
    public function validate(string $path): void;
}
