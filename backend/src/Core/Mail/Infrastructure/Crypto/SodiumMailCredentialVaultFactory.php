<?php

declare(strict_types=1);

namespace App\Core\Mail\Infrastructure\Crypto;

use App\Core\Mail\Application\MailCredentialVault;
use App\Core\Mail\Application\MailCredentialVaultFactory;

final readonly class SodiumMailCredentialVaultFactory implements MailCredentialVaultFactory
{
    public function fromKey(string $base64Key): MailCredentialVault
    {
        return new SodiumMailCredentialVault($base64Key, null, 'prod');
    }
}
