<?php

declare(strict_types=1);

namespace App\Core\Content\Infrastructure\Persistence;

use App\Core\Shared\Application\PaletteSource;
use App\Core\Shared\Infrastructure\Persistence\PaletteFilter;
use App\Core\Shared\Module\ModuleRegistry;
use Doctrine\DBAL\Connection;
use Symfony\Component\Security\Core\Authorization\AuthorizationCheckerInterface;

final readonly class ContentPalette implements PaletteSource
{
    public function __construct(private Connection $db, private PublishedTypes $types, private AuthorizationCheckerInterface $access)
    {
    }

    public function scopes(string $model): array
    {
        if ('v4' !== $model) {
            return [];
        }

        return [
            'posts'               => ['module' => ModuleRegistry::BLOG, 'permission' => 'blog.read', 'titleOnly' => true],
            ModuleRegistry::PAGES => ['module' => ModuleRegistry::PAGES, 'permission' => 'page.read', 'titleOnly' => true],
        ];
    }

    public function candidates(string $scope, string $needle): iterable
    {
        $types = $this->access->isGranted('blog.read') ? $this->types->sql() : "p.type = 'page'";
        $types .= 'posts' === $scope ? " AND p.type = 'post'" : " AND p.type <> 'post'";
        $sql = "SELECT p.id, p.type, t.title, COALESCE(l.state, 'draft') AS state, (SELECT COUNT(*) FROM page_translation tr WHERE tr.page_id = p.id) AS languages
            FROM page p JOIN page_translation t ON t.page_id = p.id
            LEFT JOIN page_language_state l ON l.page_id = p.id AND l.locale = t.locale
            WHERE p.trashed = FALSE AND " . $types;

        foreach (PaletteFilter::rows($this->db, $sql, ['t.title'], $needle, 'p.id, t.locale') as $row) {
            yield $row['id'] => [
                'title' => $row['title'],
                'meta'  => $row['state'] . ':' . $row['languages'],
                'kind'  => 'post' === $row['type'] ? 'post' : 'page',
                'route' => '/content/pages/' . $row['id'],
            ];
        }
    }
}
