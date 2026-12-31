<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\PrimaryKeyConstraint;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\Table;
use Doctrine\DBAL\Types\Types;

final class Version20261217120000 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Copy Site preferences for all five modules, including inactive modules (#2074).';
    }

    public function up(Schema $schema): void
    {
        if (!$schema->hasTable('module_settings')) {
            $table = Table::editor()->setUnquotedName('module_settings')->setColumns(
                Column::editor()->setUnquotedName('module')->setTypeName(Types::STRING)->setLength(32)->create(),
                Column::editor()->setUnquotedName('setting_key')->setTypeName(Types::STRING)->setLength(64)->create(),
                Column::editor()->setUnquotedName('setting_value')->setTypeName(Types::JSON)->create(),
                Column::editor()->setUnquotedName('version')->setTypeName(Types::INTEGER)->create(),
                Column::editor()->setUnquotedName('updated_at')->setTypeName(Types::DATETIME_IMMUTABLE)->create(),
            )->setPrimaryKeyConstraint(PrimaryKeyConstraint::editor()->setUnquotedColumnNames('module', 'setting_key')->create())->create();
            $this->applySchema($schema, $schema->edit()->addTable($table)->create());
        }
        // SQL: freeze the v3.5 source layout independently of future mappings and module defaults.
        $row = $this->connection->fetchAssociative('SELECT * FROM settings WHERE id = 1');

        if (false === $row) {
            return;
        }

        foreach ([
            'contact'    => ['confirmation' => ['contact_confirmation', false], 'notifyOperator' => ['contact_notify_operator', true], 'retentionDays' => ['contact_retention_days', 365]],
            'comments'   => ['defaultOpen' => ['comments_default_open', true], 'customersOnly' => ['comments_customers_only', false], 'notifyOperator' => ['comments_notify_operator', true]],
            'customers'  => ['registration' => ['registration', 'invitation', ['invitation', 'open', 'off']], 'accountHeaderLink' => ['account_header_link', true]],
            'blog'       => ['view' => ['blog_view', 'grid', ['grid', 'list']]],
            'statistics' => ['retentionDays' => ['usage_retention_days', 400], 'respectPrivacySignals' => ['usage_respect_signals', true]],
        ] as $module => $fields) {
            foreach ($fields as $key => $rule) {
                [$column, $default] = $rule;
                $raw = $row[$column];

                if (null === $raw && 'statistics' === $module) {
                    continue; // NULL means follow the installation's configuration until the first explicit choice.
                }
                $value = match (true) {
                    \is_bool($default) => match ($raw) {
                        true, 1, '1', 't'  => true,
                        false, 0, '0', 'f' => false,
                        default            => null,
                    },
                    \is_int($default) => \is_int($raw) || (\is_string($raw) && 1 === preg_match('/^-?[0-9]+$/D', $raw)) ? (int) $raw : null,
                    default           => \in_array($raw, $rule[2] ?? [], true) ? $raw : null,
                };

                if (null === $value || (\is_int($value) && $value < 1)) {
                    $original = json_encode($raw, \JSON_THROW_ON_ERROR|\JSON_INVALID_UTF8_SUBSTITUTE);
                    $this->warnIf(true, "Skipped invalid $module.$key = $original. The original remains in settings.");

                    continue;
                }

                if ('retentionDays' === $key && \is_int($value) && $value > 3650) {
                    $this->warnIf(true, "Capped $module.$key = $value to 3650.");
                    $value = 3650;
                }
                // SQL: replay after an interrupted upgrade must never replace a newer operator choice.
                $this->addSql(
                    'INSERT INTO module_settings (module, setting_key, setting_value, version, updated_at) SELECT ?, ?, ?, 1, CURRENT_TIMESTAMP WHERE NOT EXISTS (SELECT 1 FROM module_settings WHERE module = ? AND setting_key = ?)',
                    [$module, $key, $value, $module, $key],
                    [Types::STRING, Types::STRING, Types::JSON, Types::STRING, Types::STRING],
                );
            }
        }
    }

    public function down(Schema $schema): void
    {
        // SQL: only an empty installation can safely roll back without losing operator choices.
        if (false !== $this->connection->fetchOne('SELECT 1 FROM module_settings')) {
            $this->throwIrreversibleMigrationException('Module settings must survive upgrades. Restore the database backup.');
        }
        $this->applySchema($schema, $schema->edit()->dropTableByUnquotedName('module_settings')->create());
    }
}
