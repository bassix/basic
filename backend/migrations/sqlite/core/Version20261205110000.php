<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use App\Core\Site\Infrastructure\Persistence\CommentSettingsSchema;
use Doctrine\DBAL\Schema\Schema;

final class Version20261205110000 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Add content preferences for moderated comments (#1968).';
    }

    public function up(Schema $schema): void
    {
        $this->applySchema($schema, CommentSettingsSchema::change($schema, true));
    }

    public function down(Schema $schema): void
    {
        $this->applySchema($schema, CommentSettingsSchema::change($schema, false));
    }
}
