<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

use App\Core\Identity\Domain\User;

/** The stored state of one account, read from the database on every call (R-32-30: the session check of each request). */
final readonly class FindAccount
{
    public function __construct(private Users $users, private PermissionCatalog $catalog)
    {
    }

    public function __invoke(string $id): ?Account
    {
        $user = $this->users->byId($id);

        return $user instanceof User ? Account::of($user, $this->catalog) : null;
    }
}
