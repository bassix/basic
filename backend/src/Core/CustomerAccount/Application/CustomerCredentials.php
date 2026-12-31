<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Application;

/**
 * An account with its stored password hash, for the one comparison of a sign-in or of a password confirmation, and
 * with the address and language its mails and its sign-in windows need. It never leaves the application layer.
 */
final readonly class CustomerCredentials
{
    public function __construct(public CustomerAccount $account, #[\SensitiveParameter] public ?string $passwordHash, public string $email, public string $locale)
    {
    }
}
