<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Comment\Infrastructure\Persistence\CommentSchema;
use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Schema\Schema;

final class Version20261205100000 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Add moderated post comments and the per-post switch (#1968).';
    }

    public function up(Schema $schema): void
    {
        $schema = $this->withPage($schema);
        $this->applySchema($schema, CommentSchema::up($schema));
    }

    public function down(Schema $schema): void
    {
        $schema = $this->withPage($schema);
        $this->applySchema($schema, CommentSchema::down($schema));
    }

    private function withPage(Schema $schema): Schema
    {
        return $schema->hasTable('page') ? $schema : $schema->edit()
            ->addTable($this->sm->introspectTableByUnquotedName('page'))->create();
    }
}
