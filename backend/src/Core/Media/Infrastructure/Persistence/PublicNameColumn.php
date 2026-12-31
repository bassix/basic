<?php

declare(strict_types=1);

namespace App\Core\Media\Infrastructure\Persistence;

use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\TableEditor;
use Doctrine\DBAL\Types\Types;

/**
 * The column `media_asset.public_name` (#2596), the same on the three engines.
 *
 * The upgrade names nothing. A name in an address reaches search engines and logs and cannot be taken back, and no
 * rule can tell from stored texts which words a visitor could read before. So every medium that is public at the
 * upgrade keeps the address it has, without a name, and a name comes only from something a person sees first: the next
 * release of the medium, the field in its detail view, or the bulk action that assigns names.
 *
 * Both directions can be repeated: an existing column is kept, a missing one is not dropped twice.
 */
final class PublicNameColumn
{
    public static function change(Schema $schema, bool $up): Schema
    {
        if ($up === $schema->getTable('media_asset')->hasColumn('public_name')) {
            return $schema;
        }

        return $schema->edit()->modifyTableByUnquotedName('media_asset', static function (TableEditor $table) use ($up): void {
            if ($up) {
                $table->addColumn(Column::editor()->setUnquotedName('public_name')->setTypeName(Types::STRING)->setLength(80)->setNotNull(false)->create());
            } else {
                $table->dropColumnByUnquotedName('public_name');
            }
        })->create();
    }
}
