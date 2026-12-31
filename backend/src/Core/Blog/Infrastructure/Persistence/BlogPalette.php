<?php

declare(strict_types=1);

namespace App\Core\Blog\Infrastructure\Persistence;

use App\Core\Shared\Application\PaletteSource;
use App\Core\Shared\Infrastructure\Persistence\PaletteFilter;
use App\Core\Shared\Module\ModuleRegistry;
use Doctrine\DBAL\Connection;

final readonly class BlogPalette implements PaletteSource
{
    public function __construct(private Connection $db)
    {
    }

    public function scopes(string $model): array
    {
        if ('v4' === $model) {
            return [];
        }

        return [
            'posts'               => ['module' => ModuleRegistry::BLOG, 'permission' => 'blog.read', 'titleOnly' => true],
            ModuleRegistry::PAGES => ['module' => ModuleRegistry::PAGES, 'permission' => 'blog.read', 'titleOnly' => true],
        ];
    }

    public function candidates(string $scope, string $needle): iterable
    {
        $sql = 'SELECT p.id, p.kind, p.status, t.title, (SELECT COUNT(*) FROM blog_post_translation tr WHERE tr.post_id = p.id) AS languages
            FROM blog_post p JOIN blog_post_translation t ON t.post_id = p.id
            WHERE p.trashed = FALSE AND p.kind = ' . ('posts' === $scope ? "'post'" : "'page'");

        foreach (PaletteFilter::rows($this->db, $sql, ['t.search_text'], $needle, 'p.id, t.locale') as $row) {
            yield $row['id'] => [
                'title' => $row['title'],
                'meta'  => $row['status'] . ':' . $row['languages'],
                'kind'  => $row['kind'],
                'route' => '/content/' . $row['id'],
            ];
        }
    }
}
