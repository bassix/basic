<?php

declare(strict_types=1);

namespace App\Core\Media\Infrastructure\Persistence;

use App\Core\Shared\Application\PaletteSource;
use App\Core\Shared\Infrastructure\Persistence\PaletteFilter;
use App\Core\Shared\Module\ModuleRegistry;
use Doctrine\DBAL\Connection;

final readonly class MediaPalette implements PaletteSource
{
    public function __construct(private Connection $db)
    {
    }

    public function scopes(string $model): array
    {
        return ['media' => ['module' => ModuleRegistry::MEDIA, 'permission' => 'media.read']];
    }

    public function candidates(string $scope, string $needle): iterable
    {
        $sql = 'SELECT id, title, filename FROM media_asset WHERE trashed = FALSE';

        foreach (PaletteFilter::rows($this->db, $sql, ['search_text'], $needle, 'uploaded_at DESC, id') as $row) {
            $titles = json_decode($row['title'], true, flags: JSON_THROW_ON_ERROR);

            foreach ([...array_values($titles), $row['filename']] as $title) {
                if (\is_string($title) && '' !== $title) {
                    yield $row['id'] => ['title' => $title, 'meta' => $title === $row['filename'] ? '' : ($row['filename'] ?? ''), 'kind' => 'media', 'route' => '/media?id=' . $row['id']];
                }
            }
        }
    }
}
