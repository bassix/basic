<?php

declare(strict_types=1);

namespace App\Core\Content\Infrastructure\Persistence;

use App\Core\Site\Application\StructureEntries;
use Doctrine\DBAL\Connection;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;

/** The existing global route fence precedes the existing tree transaction; all v4 path writers share it. */
final readonly class PageWriteScope
{
    public function __construct(private StructureEntries $structure, private Connection $db)
    {
    }

    /** @template T
     * @param callable(): T $work
     *
     * @return T */
    public function run(string $root, callable $work): mixed
    {
        return $this->structure->run($root, $work);
    }

    /** @template T
     * @param callable(): T $work
     *
     * @return T */
    public function forEntry(string $entryId, callable $work): mixed
    {
        $root = $this->db->fetchOne('SELECT tree_key FROM tree_node WHERE id = ?', [$entryId]);

        if (!\is_string($root)) {
            throw new NotFoundHttpException();
        }

        return $this->run($root, $work);
    }
}
