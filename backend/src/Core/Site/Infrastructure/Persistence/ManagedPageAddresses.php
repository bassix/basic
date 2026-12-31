<?php

declare(strict_types=1);

namespace App\Core\Site\Infrastructure\Persistence;

use App\Core\Shared\Application\Records\AddressSource;
use App\Core\Shared\Application\Rejected;
use App\Core\Site\Application\PageRoutes;
use Doctrine\DBAL\Connection;

/**
 * Pages and Groups of the old model (v3) whose address changed; a Group is recorded under the id of its menu entry. Since #2661 every
 * published post has a page below its listing, too, and that is the address visitors know. The class goes away with that model (#1923).
 */
final readonly class ManagedPageAddresses implements AddressSource
{
    public function __construct(private Connection $db, private PageRoutes $routes)
    {
    }

    public function addresses(): iterable
    {
        $rows = $this->db->fetchAllAssociative("SELECT a.owner, a.locale, a.path, a.content_id, p.id AS post FROM public_address a LEFT JOIN blog_post p ON p.id = a.content_id AND p.kind = 'post' WHERE a.scope = 'page' ORDER BY a.owner, a.locale, a.path");

        if ([] === $rows) {
            return;
        }

        try {
            $paths = $this->routes->paths();
        } catch (Rejected) {
            // Two pages claim one address. The former addresses can still find their page.
            $paths = [];
        }
        $placements = array_flip(array_filter($this->routes->contentIds(), \is_string(...)));
        $addresses = [];

        foreach ($rows as $row) {
            // A text that was placed again keeps its history, as the public read does it.
            $page = isset($paths[$row['owner']]) ? (string) $row['owner'] : (string) ($placements[(string) $row['content_id']] ?? $row['owner']);
            $locale = (string) $row['locale'];
            $current = $paths[$page][$locale] ?? null;
            $addresses[$page . $locale] ??= ['owner' => $page, 'locale' => $locale, 'post' => false, 'current' => $current, 'former' => []];
            $addresses[$page . $locale]['post'] = $addresses[$page . $locale]['post'] || null !== $row['post'];

            if ($row['path'] !== $current) {
                $addresses[$page . $locale]['former'][] = (string) $row['path'];
            }
        }

        yield from array_values($addresses);
    }
}
