<?php

declare(strict_types=1);

namespace App\Tests\Support;

use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Schema\Name\OptionallyQualifiedName;

/**
 * The tables the database really has. The schema filter (config/packages/doctrine.yaml) hides those without ORM
 * mapping from the schema manager, the usage aggregates and the queue among them; a test about stored data or about
 * table names needs them all.
 */
trait AllTables
{
    /** @return list<string> */
    private static function allTables(Connection $db): array
    {
        $configuration = $db->getConfiguration();
        $filter = $configuration->getSchemaAssetsFilter();
        $configuration->setSchemaAssetsFilter(static fn (): bool => true);

        try {
            $names = $db->createSchemaManager()->introspectTableNames();
        } finally {
            $configuration->setSchemaAssetsFilter($filter);
        }

        return array_map(static fn (OptionallyQualifiedName $name): string => $name->getUnqualifiedName()->getValue(), $names);
    }
}
