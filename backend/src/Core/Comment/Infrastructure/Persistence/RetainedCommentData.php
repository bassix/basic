<?php

declare(strict_types=1);

namespace App\Core\Comment\Infrastructure\Persistence;

use App\Core\Shared\Application\RetainedModuleData;
use App\Core\Shared\Module\ModuleRegistry;
use Doctrine\DBAL\Connection;

/** Retained records, including trash, require disclosure even while the feature is off. */
final readonly class RetainedCommentData implements RetainedModuleData
{
    public function __construct(private Connection $db)
    {
    }

    public function existsFor(string $module): bool
    {
        return ModuleRegistry::COMMENTS === $module && (false !== $this->db->fetchOne('SELECT 1 FROM post_comment LIMIT 1'));
    }

    public function counts(): array
    {
        return [
            'comments' => (int) $this->db->fetchOne('SELECT COUNT(*) FROM post_comment'),
        ];
    }

    public function targets(): iterable
    {
        foreach ($this->db->iterateColumn('SELECT id FROM post_comment') as $id) {
            yield 'comments' => (string) $id;
        }
    }
}
