<?php

declare(strict_types=1);

namespace App\Core\Identity\Infrastructure\Persistence;

use App\Core\Shared\Application\PaletteSource;
use App\Core\Shared\Infrastructure\Persistence\PaletteFilter;
use App\Core\Shared\Module\ModuleRegistry;
use Doctrine\DBAL\Connection;

final readonly class IdentityPalette implements PaletteSource
{
    public function __construct(private Connection $db)
    {
    }

    public function scopes(string $model): array
    {
        return ['users' => ['module' => ModuleRegistry::ADMIN, 'permission' => 'users.read']];
    }

    public function candidates(string $scope, string $needle): iterable
    {
        $roles = ['ROLE_ADMIN', 'ROLE_EDITORIAL', 'ROLE_CONTACT'];
        $profiles = array_map(static fn (string $role): string => "CONCAT('', profiles) LIKE '%\"$role\"%'", $roles);
        $sql = "SELECT id, display_name, email AS contact_address, profiles FROM app_user WHERE status <> 'trash' AND (" . implode(' OR ', $profiles) . ')';

        foreach (PaletteFilter::rows($this->db, $sql, ['display_name', 'app_user.email'], $needle, 'id') as $row) {
            if ([] === array_intersect($roles, json_decode($row['profiles'], true, flags: JSON_THROW_ON_ERROR))) {
                continue;
            }
            $hasTitle = null !== $row['display_name'] && '' !== $row['display_name'];

            yield $row['id'] => [
                'title' => $hasTitle ? $row['display_name'] : $row['contact_address'],
                'meta'  => $hasTitle ? $row['contact_address'] : '',
                'kind'  => $scope,
                'route' => '/users',
            ];
        }
    }
}
