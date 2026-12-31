<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

use App\Core\Identity\Domain\UserStatus;
use Psr\Log\LoggerInterface;

/** Confirmation shares the sign-in password-guess budget; a second endpoint grants no extra attempts. */
final readonly class ConfirmPassword
{
    public function __construct(
        private Users $users,
        private VerifyAccountPassword $verify,
        private LoggerInterface $securityLogger,
    ) {
    }
    public function __invoke(
        string $userId,
        int $securityVersion,
        #[\SensitiveParameter]
        mixed $password,
        string $client,
        string $entry = 'admin',
    ): void {
        $account = $this->users->byId($userId) ?? throw new UnknownAccount();
        $matches = ($this->verify)($account, $password, $client, $entry);

        if (!$matches || UserStatus::Active !== $account->status() || $account->securityVersion() !== $securityVersion) {
            throw PasswordPolicy::violation('password', 'invalid');
        }
        $this->securityLogger->info('Remembered session password confirmed.', ['event' => 'password_confirmed', 'userId' => $userId]);
    }
}
