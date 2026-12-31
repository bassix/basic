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
        $this->addSql('RENAME TABLE customer TO legacy_customer, customer_address TO legacy_customer_address');
    }

    public function down(Schema $schema): void
    {
        // SQL: schema_filter hides both address book tables. Rename them with all data and links intact.
        $this->addSql('RENAME TABLE legacy_customer TO customer, legacy_customer_address TO customer_address');
    }
}
