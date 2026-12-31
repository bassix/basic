<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

/** Published Site read contract (#554): the global mail limits, or null while the settings row is missing. */
interface MailLimitsReader
{
    public function __invoke(): ?MailLimits;
}
