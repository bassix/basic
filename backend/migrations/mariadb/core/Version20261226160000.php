<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Schema\Schema;

// Maintenance covers the gap between the initial scan and trigger installation.
final class Version20261226160000 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Number both customer sources in the transaction that creates the owner.';
    }

    public function up(Schema $schema): void
    {
        // SQL: the register uses engine specific constraints and triggers, including for direct imports and profile grants.
        $this->addSql(<<<'SQL'
CREATE TABLE customer_number (
    issued VARCHAR(20) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin PRIMARY KEY,
    origin VARCHAR(6),
    owner_id VARCHAR(36),
    CONSTRAINT uniq_number_owner UNIQUE (origin, owner_id),
    CHECK ((origin IS NULL AND owner_id IS NULL) OR (origin IS NOT NULL AND origin IN ('legacy','record') AND owner_id IS NOT NULL))
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci
SQL);
        $this->addSql(<<<'SQL'
CREATE TABLE customer_number_counter (singleton INT PRIMARY KEY CHECK (singleton = 1), last_value BIGINT NOT NULL CHECK (last_value BETWEEN 10000 AND 9223372036854775807)) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci
SQL);
        $this->addSql(<<<'SQL'
CREATE TABLE customer_number_change (
    previous_number VARCHAR(20) PRIMARY KEY,
    next_number VARCHAR(20) NOT NULL,
    origin VARCHAR(6) NOT NULL,
    owner_id VARCHAR(36) NOT NULL,
    actor_id VARCHAR(36),
    changed_at TIMESTAMP NOT NULL
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci
SQL);
        $this->addSql(<<<'SQL'
CREATE INDEX idx_number_change_owner ON customer_number_change (origin, owner_id)
SQL);
        $this->addSql(<<<'SQL'
CREATE INDEX idx_number_actor ON customer_number_change (actor_id)
SQL);
        $this->addSql(<<<'SQL'
INSERT INTO customer_number (issued, origin, owner_id)
SELECT CAST(10000 + ROW_NUMBER() OVER (ORDER BY created_at, origin, owner_id) AS CHAR), origin, owner_id
FROM (SELECT created_at, 'record' AS origin, id AS owner_id FROM customer
      UNION ALL SELECT created_at, 'legacy', id FROM app_user WHERE CAST(profiles AS CHAR) LIKE '%"ROLE_CUSTOMER"%') owners
SQL);
        $this->addSql(<<<'SQL'
INSERT INTO customer_number_counter SELECT 1, 10000 + COUNT(*) FROM customer_number
SQL);
        $this->addSql(<<<'SQL'
CREATE TRIGGER number_legacy_insert AFTER INSERT ON app_user FOR EACH ROW
BEGIN
IF CAST(NEW.profiles AS CHAR) LIKE '%"ROLE_CUSTOMER"%' THEN
BEGIN
DECLARE candidate BIGINT;
DECLARE taken INT DEFAULT 1;
SELECT last_value INTO candidate FROM customer_number_counter WHERE singleton = 1 FOR UPDATE;
WHILE taken > 0 DO
    SET candidate = candidate + 1;
    SELECT COUNT(*) INTO taken FROM customer_number WHERE issued = CAST(candidate AS CHAR) FOR UPDATE;
END WHILE;
UPDATE customer_number_counter SET last_value = candidate WHERE singleton = 1;
INSERT INTO customer_number VALUES (CAST(candidate AS CHAR), 'legacy', NEW.id);
END;
END IF;
END
SQL);
        $this->addSql(<<<'SQL'
CREATE TRIGGER number_legacy_update AFTER UPDATE ON app_user FOR EACH ROW
BEGIN
IF CAST(NEW.profiles AS CHAR) LIKE '%"ROLE_CUSTOMER"%' AND CAST(OLD.profiles AS CHAR) NOT LIKE '%"ROLE_CUSTOMER"%' AND NOT EXISTS (SELECT 1 FROM customer_number WHERE origin = 'legacy' AND owner_id = NEW.id) THEN
BEGIN
DECLARE candidate BIGINT;
DECLARE taken INT DEFAULT 1;
SELECT last_value INTO candidate FROM customer_number_counter WHERE singleton = 1 FOR UPDATE;
WHILE taken > 0 DO
    SET candidate = candidate + 1;
    SELECT COUNT(*) INTO taken FROM customer_number WHERE issued = CAST(candidate AS CHAR) FOR UPDATE;
END WHILE;
UPDATE customer_number_counter SET last_value = candidate WHERE singleton = 1;
INSERT INTO customer_number VALUES (CAST(candidate AS CHAR), 'legacy', NEW.id);
END;
END IF;
END
SQL);
        $this->addSql(<<<'SQL'
CREATE TRIGGER number_legacy_delete AFTER DELETE ON app_user FOR EACH ROW
BEGIN
DELETE FROM customer_number_change WHERE origin = 'legacy' AND owner_id = OLD.id;
UPDATE customer_number SET origin = NULL, owner_id = NULL WHERE origin = 'legacy' AND owner_id = OLD.id;
UPDATE customer_number_change SET actor_id = NULL WHERE actor_id = OLD.id;
END
SQL);
        $this->addSql(<<<'SQL'
CREATE TRIGGER number_record_insert AFTER INSERT ON customer FOR EACH ROW
BEGIN
DECLARE candidate BIGINT;
DECLARE taken INT DEFAULT 1;
SELECT last_value INTO candidate FROM customer_number_counter WHERE singleton = 1 FOR UPDATE;
WHILE taken > 0 DO
    SET candidate = candidate + 1;
    SELECT COUNT(*) INTO taken FROM customer_number WHERE issued = CAST(candidate AS CHAR) FOR UPDATE;
END WHILE;
UPDATE customer_number_counter SET last_value = candidate WHERE singleton = 1;
INSERT INTO customer_number VALUES (CAST(candidate AS CHAR), 'record', NEW.id);
END
SQL);
        $this->addSql(<<<'SQL'
CREATE TRIGGER number_record_delete AFTER DELETE ON customer FOR EACH ROW
BEGIN
DELETE FROM customer_number_change WHERE origin = 'record' AND owner_id = OLD.id;
UPDATE customer_number SET origin = NULL, owner_id = NULL WHERE origin = 'record' AND owner_id = OLD.id;
END
SQL);
    }

    #[\Override]
    public function postUp(Schema $schema): void
    {
        // Doctrine also calls this hook when printing SQL without executing the CREATE statements.
        if (!$this->sm->tablesExist(['customer_number'])) {
            return;
        }

        $this->abortIf(false !== $this->connection->fetchOne(<<<'SQL'
SELECT 1 FROM customer c WHERE NOT EXISTS (SELECT 1 FROM customer_number n WHERE n.origin = 'record' AND n.owner_id = c.id)
UNION ALL
SELECT 1 FROM app_user u WHERE CAST(u.profiles AS CHAR) LIKE '%"ROLE_CUSTOMER"%'
AND NOT EXISTS (SELECT 1 FROM customer_number n WHERE n.origin = 'legacy' AND n.owner_id = u.id)
SQL), 'Customer number missing after backfill. Restore the backup before reopening writes.');
    }

    public function down(Schema $schema): void
    {
        $this->abortIf(false !== $this->connection->fetchOne('SELECT 1 FROM customer_number UNION ALL SELECT 1 FROM customer_number_change'), 'Issued customer numbers must stay reserved.');
        // SQL: remove triggers before their register. Restore the backup to recover issued numbers.
        $this->addSql('DROP TRIGGER number_record_delete');
        $this->addSql('DROP TRIGGER number_record_insert');
        $this->addSql('DROP TRIGGER number_legacy_delete');
        $this->addSql('DROP TRIGGER number_legacy_update');
        $this->addSql('DROP TRIGGER number_legacy_insert');
        $this->addSql('DROP TABLE customer_number_change');
        $this->addSql('DROP TABLE customer_number_counter');
        $this->addSql('DROP TABLE customer_number');
    }
}
