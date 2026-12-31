<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Schema\Schema;

final class Version20261222200100 extends SchemaMigration
{
    public function up(Schema $schema): void
    {
        // SQL: schema_filter hides both address book tables. Rename them with all data and links intact.
        $this->addSql('ALTER TABLE customer RENAME TO legacy_customer');
        $this->addSql('ALTER TABLE customer_address RENAME TO legacy_customer_address');
        $this->addSql('ALTER INDEX customer_pkey RENAME TO legacy_customer_pkey');
        $this->addSql('ALTER INDEX customer_address_pkey RENAME TO legacy_customer_address_pkey');
    }

    public function down(Schema $schema): void
    {
        // SQL: schema_filter hides both address book tables. Rename them with all data and links intact.
        $this->addSql('ALTER TABLE legacy_customer RENAME TO customer');
        $this->addSql('ALTER TABLE legacy_customer_address RENAME TO customer_address');
        $this->addSql('ALTER INDEX legacy_customer_pkey RENAME TO customer_pkey');
        $this->addSql('ALTER INDEX legacy_customer_address_pkey RENAME TO customer_address_pkey');
    }
}
