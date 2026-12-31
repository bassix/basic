<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

/**
 * Published Site read contract (#554): the resolved mail routing snapshot ({@see OperatorMailRouting}), or null without
 * an operator. Foreign contexts depend on this port, not on the use case behind it.
 */
interface MailRoutingReader
{
    public function __invoke(): ?OperatorMailRouting;
}
