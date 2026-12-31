<?php

declare(strict_types=1);

namespace App\Core\Contact\Infrastructure\Persistence;

use App\Core\Shared\Application\PaletteSource;
use App\Core\Shared\Infrastructure\Persistence\PaletteFilter;
use App\Core\Shared\Module\ModuleRegistry;
use Doctrine\DBAL\Connection;

final readonly class ContactPalette implements PaletteSource
{
    public function __construct(private Connection $db)
    {
    }

    public function scopes(string $model): array
    {
        return ['contact' => ['module' => ModuleRegistry::CONTACT, 'permission' => 'contact.read']];
    }

    public function candidates(string $scope, string $needle): iterable
    {
        $sql = "SELECT id, subject, name, email AS contact_address FROM contact_request WHERE status <> 'trash'";

        foreach (PaletteFilter::rows($this->db, $sql, ['subject', 'name', 'contact_request.email'], $needle, 'created_at DESC, id') as $row) {
            $hasTitle = null !== $row['subject'] && '' !== $row['subject'];

            yield $row['id'] => [
                'title' => $hasTitle ? $row['subject'] : $row['name'],
                'meta'  => ($hasTitle ? $row['name'] . ' · ' : '') . $row['contact_address'],
                'kind'  => 'contact',
                'route' => '/contact/requests/' . $row['id'],
            ];
        }
    }
}
