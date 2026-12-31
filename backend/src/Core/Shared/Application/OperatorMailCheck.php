<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

interface OperatorMailCheck
{
    public function inspect(MailAddressCheck $check, bool $allowUnseeded): void;
}
