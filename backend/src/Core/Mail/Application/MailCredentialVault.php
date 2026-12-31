<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

interface MailCredentialVault
{
    public function seal(string $plain): string;
    public function open(string $sealed): string;
    public function keyId(): string;
}
