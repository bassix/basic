<?php

declare(strict_types=1);

namespace App\Core\Site\Infrastructure\Persistence;

use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\TableEditor;
use Doctrine\DBAL\Types\Types;

/** Additive preferences only; migrations never create demo comments or activate the module. */
final class CommentSettingsSchema
{
    private const array DEFAULTS = [
        'comments_default_open'    => true,
        'comments_customers_only'  => false,
        'comments_notify_operator' => true,
    ];

    public static function change(Schema $schema, bool $up): Schema
    {
        return $schema->edit()->modifyTableByUnquotedName('settings', static function (TableEditor $table) use ($up): void {
            foreach (self::DEFAULTS as $name => $default) {
                if ($up) {
                    $table->addColumn(Column::editor()->setUnquotedName($name)
                        ->setTypeName(Types::BOOLEAN)->setDefaultValue($default)->create());
                } else {
                    $table->dropColumnByUnquotedName($name);
                }
            }
        })->create();
    }
}
