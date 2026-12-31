<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

interface MailCredentialVaultFactory
{
    public function fromKey(string $base64Key): MailCredentialVault;
}
