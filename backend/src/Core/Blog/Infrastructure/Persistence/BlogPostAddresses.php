<?php

declare(strict_types=1);

namespace App\Core\Blog\Infrastructure\Persistence;

use App\Core\Shared\Application\Records\AddressSource;
use Doctrine\DBAL\Connection;

/** The own address history of the posts of the old model (v3), read below /blog, where all of them lived before #2661. It goes away together with that model (#1923). */
final readonly class BlogPostAddresses implements AddressSource
{
    private const string ROOT = 'blog/';

    public function __construct(private Connection $db)
    {
    }

    public function addresses(): iterable
    {
        $addresses = [];

        foreach ($this->db->iterateAssociative("SELECT a.owner, a.locale, a.path, t.slug FROM public_address a LEFT JOIN blog_post_translation t ON t.post_id = a.owner AND t.locale = a.locale WHERE a.scope = 'post' ORDER BY a.owner, a.locale, a.path") as $row) {
            $key = $row['owner'] . $row['locale'];
            $addresses[$key] ??= ['owner' => (string) $row['owner'], 'locale' => (string) $row['locale'], 'post' => true, 'current' => null === $row['slug'] ? null : self::ROOT . $row['slug'], 'former' => []];

            if ($row['path'] !== $row['slug']) {
                $addresses[$key]['former'][] = self::ROOT . $row['path'];
            }
        }

        yield from array_values($addresses);
    }
}
