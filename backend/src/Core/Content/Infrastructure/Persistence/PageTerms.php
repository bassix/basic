<?php

declare(strict_types=1);

namespace App\Core\Content\Infrastructure\Persistence;

use App\Core\Content\Application\EditorTaxonomy;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Types\Types;
use Symfony\Component\Uid\Uuid;

/** Shared validation and writes for the editor and trusted console loaders. */
final readonly class PageTerms
{
    public function __construct(private Connection $db, private EditorTaxonomy $taxonomy)
    {
    }

    /** @param list<string> $previous
     * @return list<string> */
    public function valid(mixed $raw, string $kind, int $limit, string $field, array $previous = []): array
    {
        if (!\is_array($raw) || !array_is_list($raw) || \count($raw) > $limit || \count(array_unique($raw, \SORT_REGULAR)) !== \count($raw)) {
            EditorInput::fail($field, 'invalid');
        }
        $ids = array_map(static function (mixed $value) use ($field): string {
            // The unchanged term tables also contain the set reader's version-five IDs.
            if (!is_string($value) || !Uuid::isValid($value)) {
                EditorInput::fail($field, 'invalid');
            }

            return $value;
        }, $raw);

        if (!$this->taxonomy->valid($ids, $kind, $previous)) {
            EditorInput::fail($field, 'unavailable');
        }

        return $ids;
    }

    /** @param list<string> $categories
     * @param list<string> $tags */
    public function replace(string $id, array $categories, array $tags): void
    {
        foreach (['page_category' => $categories, 'page_tag' => $tags] as $table => $terms) {
            $this->db->delete($table, ['page_id' => $id], ['page_id' => Types::STRING]);

            foreach ($terms as $termId) {
                $this->db->insert($table, ['page_id' => $id, 'term_id' => $termId], ['page_id' => Types::STRING, 'term_id' => Types::STRING]);
            }
        }
    }
}
