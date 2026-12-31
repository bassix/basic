<?php

declare(strict_types=1);

namespace App\Core\Identity\Infrastructure\Persistence;

use App\Core\Identity\Application\StaffAccess;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\ParameterType;
use Symfony\Component\DependencyInjection\Attribute\AutowireMethodOf;

final readonly class EraseIdentityData
{
    /** @param \Closure(string): void $eraseCustomerData */
    public function __construct(
        private Connection $db,
        #[AutowireMethodOf(StaffAccess::class, lazy: true)]
        private \Closure $eraseCustomerData,
    ) {
    }

    public function erase(string $type, string $key): bool
    {
        if (!\in_array($type, ['customers', 'invitations'], true)) {
            return false;
        }

        if ('customers' === $type) {
            ($this->eraseCustomerData)($key);
        } else {
            $this->db->executeStatement("DELETE FROM invitation WHERE id = ? AND entry = 'account'", [$key], [ParameterType::STRING]);
        }

        return true;
    }
}
