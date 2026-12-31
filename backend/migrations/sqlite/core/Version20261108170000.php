<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\TableEditor;
use Doctrine\DBAL\Types\Types;

final class Version20261108170000 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Protect all existing images until an explicit verified preview release (#848).';
    }

    public function up(Schema $schema): void
    {
        $this->applySchema($schema, $schema->edit()->modifyTableByUnquotedName('media_asset', static function (TableEditor $table): void {
            $table->addColumn(Column::editor()->setUnquotedName('released_profile')->setTypeName(Types::STRING)->setLength(67)->setNotNull(false)->create());
            $table->addColumn(Column::editor()->setUnquotedName('released_variants')->setTypeName(Types::JSON)->setNotNull(false)->create());
            $table->addColumn(Column::editor()->setUnquotedName('release_revision')->setTypeName(Types::INTEGER)->setNotNull(true)->setDefaultValue(0)->create());
            $table->addColumn(Column::editor()->setUnquotedName('release_evidence')->setTypeName(Types::JSON)->setNotNull(false)->create());
        })->create());
    }

    public function down(Schema $schema): void
    {
        // Rolling back authorization state can never make an old static responder safe.
        $this->throwIrreversibleMigrationException('Keep ingress gated; restore the paired backup or repair forward.');
    }
}
