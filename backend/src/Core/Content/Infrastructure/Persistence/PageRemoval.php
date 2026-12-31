<?php

declare(strict_types=1);

namespace App\Core\Content\Infrastructure\Persistence;

use App\Core\Site\Application\StructureEntries;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Types\Types;

/** Caller owns the route/tree transaction; Structure promotes surviving children. */
final readonly class PageRemoval
{
    public function __construct(private Connection $db, private StructureEntries $structure)
    {
    }

    public function remove(string $id, string $root, string $entry): void
    {
        foreach (['page_content', 'page_public_content', 'page_translation', 'page_path', 'page_language_state', 'page_snapshot', 'page_category', 'page_tag'] as $table) {
            $this->db->delete($table, ['page_id' => $id], ['page_id' => Types::STRING]);
        }
        $this->db->delete('page', ['id' => $id], ['id' => Types::STRING]);
        $this->structure->removePage($root, $entry);
    }
}
