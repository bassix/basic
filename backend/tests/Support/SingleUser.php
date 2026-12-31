<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Core\Identity\Application\Users;
use App\Core\Identity\Domain\User;
use App\Core\Shared\Domain\EmailAddress;

/** One stored account; counts the lookups by address. */
final class SingleUser implements Users
{
    public int $lookups = 0;

    public function __construct(private readonly User $user)
    {
    }

    public function add(User $user): void
    {
    }

    public function save(User $user): void
    {
    }

    public function remove(User $user): void
    {
    }

    public function byEmail(EmailAddress $email): ?User
    {
        ++$this->lookups;

        return $email->value === $this->user->email()->value ? $this->user : null;
    }

    public function all(): array
    {
        return [$this->user];
    }

    public function activeAdmins(): array
    {
        return $this->user->isActiveAdmin() ? [$this->user->id] : [];
    }

    public function byId(string $id): ?User
    {
        return $id === $this->user->id ? $this->user : null;
    }
}
