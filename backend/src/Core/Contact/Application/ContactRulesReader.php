<?php

declare(strict_types=1);

namespace App\Core\Contact\Application;

interface ContactRulesReader
{
    public function __invoke(): ?ContactRules;
}
