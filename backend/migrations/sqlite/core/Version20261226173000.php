<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Schema\Schema;

// The previous application can ignore the nullable column.
final class Version20261226173000 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Keep a staff description of the work a contact person does.';
    }

    public function up(Schema $schema): void
    {
        // SQL: the filtered table is outside the schema editor. Keep its references and existing rows intact.
        $this->addSql('ALTER TABLE customer_person ADD COLUMN job_function VARCHAR(100) DEFAULT NULL');
    }

    public function down(Schema $schema): void
    {
        $this->abortIf(false !== $this->connection->fetchOne('SELECT 1 FROM customer_person WHERE job_function IS NOT NULL'), 'A contact person has a function.');
        $this->addSql('ALTER TABLE customer_person DROP COLUMN job_function');
    }
}
