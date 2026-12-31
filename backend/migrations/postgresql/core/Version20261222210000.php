<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Media\Infrastructure\Persistence\PublicNameColumn;
use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Schema\Schema;

final class Version20261222210000 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'A speaking name in public media addresses: the column; no medium is named by the upgrade (#2596).';
    }

    public function up(Schema $schema): void
    {
        // The column only: media that are public keep their address without a name, see PublicNameColumn.
        $this->applySchema($schema, PublicNameColumn::change($schema, true));
    }

    public function down(Schema $schema): void
    {
        $this->applySchema($schema, PublicNameColumn::change($schema, false));
    }
}
