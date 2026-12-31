<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

final class Version20261225150000 extends AbstractMigration
{
    public function getDescription(): string
    {
        return 'Contact requests and comments are found by their e-mail address, for the page of a customer (#2517).';
    }

    public function up(Schema $schema): void
    {
        $this->addSql('CREATE INDEX idx_contact_request_address ON contact_request (email, status)');
        $this->addSql('CREATE INDEX idx_comment_address ON post_comment (author_email, status)');
        $this->addSql('CREATE INDEX idx_contact_request_address_lower ON contact_request ((LOWER(email)))');
        $this->addSql('CREATE INDEX idx_comment_address_lower ON post_comment ((LOWER(author_email)))');
    }

    public function down(Schema $schema): void
    {
        $this->addSql('DROP INDEX idx_contact_request_address');
        $this->addSql('DROP INDEX idx_comment_address');
        $this->addSql('DROP INDEX idx_contact_request_address_lower');
        $this->addSql('DROP INDEX idx_comment_address_lower');
    }
}
