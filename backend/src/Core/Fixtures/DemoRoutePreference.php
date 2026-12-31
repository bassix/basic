<?php

declare(strict_types=1);

namespace App\Core\Fixtures;

use App\Core\Site\Application\PageRoutePreference;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Types\Types;

/** Durable target placements resolve only old/new collisions; foreign and target/target collisions still refuse. */
final readonly class DemoRoutePreference implements PageRoutePreference
{
    public function __construct(private Connection $db)
    {
    }

    public function winner(string $first, string $second): ?string
    {
        $query = 'SELECT id FROM fixture_load WHERE id LIKE ? OR id LIKE ?';
        $ids = $this->db->fetchFirstColumn($query, ['rc-%', 'rr-%'], [Types::STRING, Types::STRING]);
        $preferred = $retiring = [];

        foreach ($ids as $id) {
            $value = (string) $id;
            $identity = substr($value, -V4SetRecords::ID_LENGTH);
            $scope = explode('-', $value)[1];

            if (str_starts_with($value, 'rc-')) {
                $preferred[$scope][$identity] = true;
            } else {
                $retiring[$scope][$identity] = true;
            }
        }

        foreach ($preferred as $scope => $active) {
            if (isset($active[$first], $retiring[$scope][$second])) {
                return $first;
            }

            if (isset($active[$second], $retiring[$scope][$first])) {
                return $second;
            }
        }

        return null;
    }
}
