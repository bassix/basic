<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Infrastructure\Persistence;

use App\Core\Shared\Application\PaletteSource;
use App\Core\Shared\Infrastructure\Persistence\PaletteFilter;
use App\Core\Shared\Module\ModuleRegistry;
use Doctrine\DBAL\Connection;

final readonly class NewsletterPalette implements PaletteSource
{
    public function __construct(private Connection $db)
    {
    }

    public function scopes(string $model): array
    {
        return ['newsletter' => ['module' => ModuleRegistry::NEWSLETTER, 'permission' => 'newsletter.subscribers.read']];
    }

    public function candidates(string $scope, string $needle): iterable
    {
        $sql = "SELECT id, name, email AS contact_address FROM newsletter_subscriber WHERE status <> 'trash'";

        foreach (PaletteFilter::rows($this->db, $sql, ['name', 'newsletter_subscriber.email'], $needle, 'id') as $row) {
            $hasTitle = null !== $row['name'] && '' !== $row['name'];

            yield $row['id'] => [
                'title' => $hasTitle ? $row['name'] : $row['contact_address'],
                'meta'  => $hasTitle ? $row['contact_address'] : '',
                'kind'  => 'newsletter',
                'route' => '/newsletter/subscribers/' . $row['id'],
            ];
        }
    }
}
