<?php

declare(strict_types=1);

namespace App\Core\Content\Application;

/** Reuses the existing transition table without importing the legacy editorial model. */
interface PublicationRules
{
    /** @return list<string> */
    public function transitions(string $from): array;
    public function action(string $from, string $to): string;
}
