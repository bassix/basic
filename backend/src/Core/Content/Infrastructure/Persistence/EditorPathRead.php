<?php

declare(strict_types=1);

namespace App\Core\Content\Infrastructure\Persistence;

use App\Core\Content\Domain\PagePath;
use Doctrine\DBAL\Connection;

/** Planned addresses survive released claims in trash; only stored current claims are public. */
final readonly class EditorPathRead
{
    public const string COLUMNS = ', ancestor.lft, ancestor_page.id AS ancestor_page_id, segment.slug AS segment, entry.target_type, entry.address';

    public function __construct(private Connection $db)
    {
    }

    /** @param 't'|'l' $owner */
    public static function joins(string $owner): string
    {
        return ' JOIN page owner ON owner.id = ' . $owner . '.page_id JOIN tree_node leaf ON leaf.id = owner.node_id JOIN tree_node ancestor ON ancestor.tree_key = leaf.tree_key AND ancestor.lft <= leaf.lft AND ancestor.rgt >= leaf.rgt JOIN navigation_entry entry ON entry.id = ancestor.id LEFT JOIN page ancestor_page ON ancestor_page.node_id = ancestor.id LEFT JOIN page_translation segment ON segment.page_id = ancestor_page.id AND segment.locale = ' . $owner . '.locale';
    }

    /** @return array<string,string|null> */
    public function page(string $id): array
    {
        return self::paths($this->db->fetchAllAssociative('SELECT t.page_id,t.locale' . self::COLUMNS . ' FROM page_translation t' . self::joins('t') . ' WHERE t.page_id = ? ORDER BY t.locale,ancestor.lft', [$id]))[$id] ?? [];
    }

    /** @param list<array<string,mixed>> $rows
     * @return array<string,array<string,string|null>> */
    public static function paths(array $rows): array
    {
        $paths = [];

        foreach ($rows as $row) {
            $id = (string) $row['page_id'];
            $locale = (string) $row['locale'];
            $previous = $paths[$id][$locale] ?? '';

            if (array_key_exists($locale, $paths[$id] ?? []) && null === $paths[$id][$locale]) {
                continue;
            }
            $segment = '';

            if (null !== $row['ancestor_page_id']) {
                $segment = null === $row['segment'] ? null : (string) $row['segment'];
            } elseif ('group' === $row['target_type'] && is_string($row['address'])) {
                $address = json_decode($row['address'], true, 8, JSON_THROW_ON_ERROR);

                if (is_array($address) && true === ($address['enabled'] ?? false)) {
                    $value = $address['slugs'][$locale]['slug'] ?? null;
                    $segment = is_string($value) ? $value : null;
                }
            }
            $paths[$id][$locale] = null === $segment ? null : PagePath::compose($previous, $segment, null !== $row['ancestor_page_id']);
        }

        return $paths;
    }
}
