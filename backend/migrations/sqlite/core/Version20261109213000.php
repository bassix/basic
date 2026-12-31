<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\PrimaryKeyConstraint;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\Table;
use Doctrine\DBAL\Schema\UniqueConstraint;
use Doctrine\DBAL\Types\Types;

final class Version20261109213000 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Independent editorial Page routes, shared content references and the real Footer binding (#914).';
    }
    public function up(Schema $schema): void
    {
        $table = Table::editor()->setUnquotedName('managed_page')->setColumns(
            Column::editor()->setUnquotedName('id')->setTypeName(Types::STRING)->setLength(36)->create(),
            Column::editor()->setUnquotedName('owner_id')->setTypeName(Types::STRING)->setLength(36)->create(),
            Column::editor()->setUnquotedName('kind')->setTypeName(Types::STRING)->setLength(16)->create(),
            Column::editor()->setUnquotedName('labels')->setTypeName(Types::JSON)->create(),
            Column::editor()->setUnquotedName('slugs')->setTypeName(Types::JSON)->create(),
            Column::editor()->setUnquotedName('content_id')->setTypeName(Types::STRING)->setLength(36)->setNotNull(false)->create(),
            Column::editor()->setUnquotedName('members')->setTypeName(Types::JSON)->create(),
            Column::editor()->setUnquotedName('listing')->setTypeName(Types::STRING)->setLength(16)->create(),
            Column::editor()->setUnquotedName('published')->setTypeName(Types::BOOLEAN)->create(),
            Column::editor()->setUnquotedName('version')->setTypeName(Types::INTEGER)->create(),
        )->setPrimaryKeyConstraint(PrimaryKeyConstraint::editor()->setUnquotedColumnNames('id')->create())
            ->setUniqueConstraints(UniqueConstraint::editor()->setUnquotedName('uniq_managed_owner')->setUnquotedColumnNames('owner_id')->create())->create();
        $this->applySchema($schema, $schema->edit()->addTable($table)->create());
        // SQL: initial display/binding metadata only; no content or URL backfill and no structure initialization.
        $header = ['en' => 'Main Header', 'de' => 'Hauptnavigation', 'pl' => 'Menu główne', 'fr' => 'Navigation principale', 'es' => 'Navegación principal', 'nl' => 'Hoofdnavigatie', 'it' => 'Navigazione principale'];
        $footer = ['en' => 'Footer', 'de' => 'Fußzeile', 'pl' => 'Stopka', 'fr' => 'Pied de page', 'es' => 'Pie de página', 'nl' => 'Voettekst', 'it' => 'Piè di pagina'];
        $this->addSql('UPDATE tree_root SET labels = ? WHERE tree_key = ?', [json_encode($header, JSON_THROW_ON_ERROR), 'nav:main']);
        $this->addSql('INSERT INTO tree_root (tree_key, consumer, purpose, labels, sort_order) VALUES (?, ?, ?, ?, ?)', ['nav:footer', 'site.navigation', 'navigation', json_encode($footer, JSON_THROW_ON_ERROR), 1]);
    }
    public function down(Schema $schema): void
    {
        $this->applySchema($schema, $schema->edit()->dropTableByUnquotedName('managed_page')->create());
        // SQL: remove only the descriptor introduced by this version; no runtime tree is silently removed.
        $this->addSql('DELETE FROM tree_root WHERE tree_key = ?', ['nav:footer']);
    }
}
