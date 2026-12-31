<?php

declare(strict_types=1);

namespace App\Core\Site\Infrastructure\Persistence;

use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\SiteLanguages;
use App\Core\Shared\Module\ModuleRegistry;
use App\Core\Site\Application\BlogAddress;
use App\Core\Site\Application\NavigationRoots;
use App\Core\Site\Application\PageRoutes;
use App\Core\Site\Domain\ManagedPage;
use App\Core\Site\Domain\NavigationEntry;
use Doctrine\DBAL\Connection;

/** The Blog listing among the managed Pages (v3): one read of the Blog listings and the entries above them, whatever else the site holds. */
final readonly class ManagedBlogAddress implements BlogAddress
{
    public function __construct(private Connection $db, private ModuleGate $modules, private SiteLanguages $languages)
    {
    }

    public function paths(): array
    {
        if (!$this->modules->isActive(ModuleRegistry::BLOG)) {
            return [];
        }

        try {
            [$trees, $owners] = $this->placements();
            $routes = PageRoutes::project($trees, $owners)['routes'];
        } catch (Rejected|\JsonException|\InvalidArgumentException|\TypeError) {
            // The menu and the page read report a broken structure; the site settings stay readable without this address.
            return [];
        }
        $addresses = [];

        // The routes come in menu order, so the first listing with a path in a language wins.
        foreach ($routes as ['page' => $page, 'locale' => $locale, 'path' => $path]) {
            if ($page instanceof ManagedPage && $this->isPublicBlog($page) && $this->languages->allows($locale)) {
                $addresses[$locale] ??= '/' . $locale . '/' . $path;
            }
        }

        return $addresses;
    }

    private function isPublicBlog(ManagedPage $page): bool
    {
        return 'listing' === $page->kind && ModuleRegistry::BLOG === $page->listing && $page->published;
    }

    /** The branch from the top of the menu to each published Blog listing, as the one route projection reads it.
     * @return array{list<array{id: string, nodes: list<array{id: string, parent: ?string}>, entries: array<string, NavigationEntry>}>, array<string, ManagedPage>} */
    private function placements(): array
    {
        $rows = $this->db->fetchAllAssociative(
            'SELECT n.tree_key, n.id, n.parent_id, e.labels, e.target_type, e.target_value, e.address,'
            . ' p.id AS page_id, p.kind, p.labels AS page_labels, p.slugs, p.listing, p.published'
            . ' FROM managed_page b'
            . ' JOIN tree_node l ON l.id = b.owner_id'
            . ' JOIN tree_root r ON r.tree_key = l.tree_key AND r.consumer = ?'
            . ' JOIN tree_node n ON n.tree_key = l.tree_key AND n.lft <= l.lft AND n.rgt >= l.rgt'
            . ' LEFT JOIN navigation_entry e ON e.id = n.id'
            . ' LEFT JOIN managed_page p ON p.owner_id = n.id'
            . " WHERE b.kind = 'listing' AND b.listing = ? AND b.published = TRUE"
            . ' ORDER BY r.sort_order, r.tree_key, n.lft',
            [NavigationRoots::CONSUMER, ModuleRegistry::BLOG],
        );
        $trees = $owners = $seen = [];

        foreach ($rows as $row) {
            $node = (string) $row['id'];
            $tree = (string) $row['tree_key'];

            // An entry above two listings comes once per listing.
            if (isset($seen[$node])) {
                continue;
            }
            $seen[$node] = true;
            $trees[$tree] ??= ['id' => $tree, 'nodes' => [], 'entries' => []];
            $trees[$tree]['nodes'][] = ['id' => $node, 'parent' => null === $row['parent_id'] ? null : (string) $row['parent_id']];

            if (null !== $row['target_type']) {
                $trees[$tree]['entries'][$node] = new NavigationEntry($node, $this->json($row['labels']), (string) $row['target_type'], (string) $row['target_value'], address: null === $row['address'] ? null : $this->json($row['address']));
            }

            if (null !== $row['page_id']) {
                /** @var array<string, array{slug: string, automatic: bool}> $slugs */
                $slugs = $this->json($row['slugs']);
                $owners[$node] = new ManagedPage((string) $row['page_id'], $node, (string) $row['kind'], $this->json($row['page_labels']), $slugs, null, listing: (string) $row['listing'], published: \in_array($row['published'], [true, 1, '1', 't', 'true'], true));
            }
        }

        return [array_values($trees), $owners];
    }

    /** @return array<string, mixed> The domain objects check what stands in it. */
    private function json(mixed $value): array
    {
        $decoded = json_decode((string) $value, true, 8, \JSON_THROW_ON_ERROR);

        return \is_array($decoded) ? $decoded : throw new \InvalidArgumentException('Invalid stored structure.');
    }
}
