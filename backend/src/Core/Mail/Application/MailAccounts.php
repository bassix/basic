<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

use App\Core\Mail\Domain\MailAccount;

interface MailAccounts
{
    public function current(): ?MailAccount;
    public function save(MailAccount $account): void;
    public function rotate(MailAccount $account): void;
}
