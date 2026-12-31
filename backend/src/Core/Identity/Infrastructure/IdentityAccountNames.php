<?php

declare(strict_types=1);

namespace App\Core\Identity\Infrastructure;

use App\Core\Identity\Application\Users;
use App\Core\Identity\Domain\User;
use App\Core\Shared\Application\AccountNames;

final readonly class IdentityAccountNames implements AccountNames
{
    public function __construct(private Users $users)
    {
    }

    public function name(string $id): ?string
    {
        $user = $this->users->byId($id);
        $name = $user instanceof User ? $user->displayName() : null;

        return null !== $name && '' !== trim($name) && !str_contains($name, '@') ? $name : null;
    }
}
