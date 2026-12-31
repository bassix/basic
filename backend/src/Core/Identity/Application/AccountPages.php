<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

use App\Core\Identity\Domain\Profile;
use App\Core\Identity\Domain\User;
use App\Core\Identity\Domain\UserStatus;
use App\Core\Shared\Application\AdminListWindow;

/** Directory reads are bounded before invitations or mail status are loaded. */
interface AccountPages
{
    /**
     * @return array{
     *     items: list<User>,
     *     total: int,
     *     counts: array<string, int>,
     * }
     */
    public function page(
        AdminListWindow $window,
        string $search,
        ?Profile $profile,
        ?UserStatus $status,
        bool $includeTrash,
        string $sort,
        string $direction,
        AccountKind $kind = AccountKind::Staff,
        string $locale = '',
    ): array;
}
