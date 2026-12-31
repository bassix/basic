<?php

declare(strict_types=1);

// Exact dump-sql statements only: never allow a whole table, a column prefix or a combined ALTER.
// SQLite's INTEGER primary key aliases rowid even without AUTOINCREMENT. DBAL's full-schema introspection marks
// it autoincrement; the shared ORM mapping correctly has no generated singleton id (managed_page_catalog).
// SQLite stores named UNIQUE constraints as sqlite_autoindex_*; DBAL excludes these indexes from introspection.
// The migrated managed_page and remember_device constraints already enforce the mapped uniqueness. Keep them.
$catalogReason = 'Keep the assigned SQLite INTEGER singleton primary key; rowid alias is not an ORM generator.';
$uniqueReason = 'Keep the migrated SQLite UNIQUE constraint; DBAL hides its sqlite_autoindex backing index.';
$pageColumns = 'id, owner_id, kind, labels, slugs, content_id, members, listing, published, version, include_sub_listings';
$pageDefinition = 'id VARCHAR(36) NOT NULL, owner_id VARCHAR(36) NOT NULL, kind VARCHAR(16) NOT NULL, '
    . 'labels CLOB NOT NULL, slugs CLOB NOT NULL, content_id VARCHAR(36) DEFAULT NULL, members CLOB NOT NULL, '
    . 'listing VARCHAR(16) NOT NULL, published BOOLEAN NOT NULL, version INTEGER NOT NULL, '
    . 'include_sub_listings BOOLEAN DEFAULT 1 NOT NULL, PRIMARY KEY (id)';
$deviceColumns = 'id, user_id, label, created_at, last_used_at, expires_at, security_version, series, validator_hash, '
    . 'token_used_at, remember_until, previous_validator_hash, entry';
$deviceDefinition = 'id VARCHAR(36) NOT NULL, user_id VARCHAR(36) NOT NULL, label VARCHAR(80) NOT NULL, '
    . 'created_at INTEGER NOT NULL, last_used_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, '
    . 'security_version INTEGER NOT NULL, series VARCHAR(88) DEFAULT NULL, validator_hash VARCHAR(129) DEFAULT NULL, '
    . 'token_used_at INTEGER DEFAULT NULL, remember_until INTEGER DEFAULT NULL, previous_validator_hash VARCHAR(129) DEFAULT NULL, '
    . "entry VARCHAR(7) DEFAULT 'admin' NOT NULL, PRIMARY KEY (id)";

return [
    'sqlite' => [
        'CREATE TEMPORARY TABLE __temp__managed_page_catalog AS SELECT id, revision FROM managed_page_catalog;'            => $catalogReason,
        'DROP TABLE managed_page_catalog;'                                                                                 => $catalogReason,
        'CREATE TABLE managed_page_catalog (id INTEGER NOT NULL, revision INTEGER NOT NULL, PRIMARY KEY (id));'            => $catalogReason,
        'INSERT INTO managed_page_catalog (id, revision) SELECT id, revision FROM __temp__managed_page_catalog;'           => $catalogReason,
        'DROP TABLE __temp__managed_page_catalog;'                                                                         => $catalogReason,
        'CREATE TEMPORARY TABLE __temp__managed_page AS SELECT ' . $pageColumns . ' FROM managed_page;'                    => $uniqueReason,
        'DROP TABLE managed_page;'                                                                                         => $uniqueReason,
        'CREATE TABLE managed_page (' . $pageDefinition . ');'                                                             => $uniqueReason,
        'INSERT INTO managed_page (' . $pageColumns . ') SELECT ' . $pageColumns . ' FROM __temp__managed_page;'           => $uniqueReason,
        'DROP TABLE __temp__managed_page;'                                                                                 => $uniqueReason,
        'CREATE UNIQUE INDEX uniq_managed_owner ON managed_page (owner_id);'                                               => $uniqueReason,
        'CREATE TEMPORARY TABLE __temp__remember_device AS SELECT ' . $deviceColumns . ' FROM remember_device;'            => $uniqueReason,
        'DROP TABLE remember_device;'                                                                                      => $uniqueReason,
        'CREATE TABLE remember_device (' . $deviceDefinition . ');'                                                        => $uniqueReason,
        'INSERT INTO remember_device (' . $deviceColumns . ') SELECT ' . $deviceColumns . ' FROM __temp__remember_device;' => $uniqueReason,
        'DROP TABLE __temp__remember_device;'                                                                              => $uniqueReason,
        'CREATE INDEX idx_device_user ON remember_device (user_id, expires_at);'                                           => $uniqueReason,
        'CREATE UNIQUE INDEX uniq_device_series ON remember_device (series);'                                              => $uniqueReason,
    ],
    'postgres' => [],
    'mariadb'  => [
        // Each match also requires a live information_schema definition matching the mapping except for collation.
        // Version20261029000100: byte equality keeps distinct accented email addresses distinct (UsersTest).
        'ALTER TABLE app_user CHANGE email email VARCHAR(254) NOT NULL;' => 'Keep app_user.email utf8mb4_bin (plan/90-reference/97-stack-conventions.md).',
        // Version20261107000200: exact normalized sibling names, not accent folding (MediaMigrationTest).
        'ALTER TABLE media_folder CHANGE name_lower name_lower VARCHAR(300) NOT NULL;' => 'Keep media_folder.name_lower utf8mb4_bin (MediaMigrationTest).',
    ],
];
