<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure\Records;

use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Schema\Name\OptionallyQualifiedName;

/**
 * Every table that does not travel, with the reason (#2600). `RecordsCarryOverTest::testEveryTableAndEveryColumnIsClassified` compares
 * this list and the declared tables with the migrated schema: a new table has to be put into one of them.
 */
final readonly class LeftBehind
{
    /** Read by a record source under another name, with the columns that it reads or leaves on purpose. */
    public const array TRANSLATED = [
        'customer_number'         => ['issued', 'origin', 'owner_id'],
        'customer_number_counter' => ['singleton', 'last_value'],
        'customer_number_change'  => ['previous_number', 'next_number', 'origin', 'owner_id', 'actor_id', 'changed_at'],
        'customer'                => ['default_billing_address_id', 'default_shipping_address_id', 'main_person_id'], 'legacy_customer' => ['user_id', 'revision', 'default_id'], 'legacy_customer_address' => ['id', 'user_id', 'created_at', 'postal']];

    /** Rows in these tables are named in the output, so that the operator compares them with the content set. */
    public const array NAMED = [
        'page'             => self::FROM_SET,
        'content'          => self::FROM_SET,
        'blog_post'        => self::FROM_SET,
        'blog_term'        => self::FROM_SET,
        'blog_term_alias'  => 'former addresses of categories and tags; not carried over',
        'managed_page'     => self::FROM_SET,
        'navigation_entry' => self::FROM_SET,
        'media_asset'      => self::FROM_SET . ', with its texts and its public file name',
        'media_folder'     => self::FROM_SET,
        'invitation'       => 'open links live for two days; invite again',
        // As the sign-ups of today that were never confirmed (CarriedCustomers), in every state.
        'customer_registration' => 'sign-ups of customers who never confirmed their address; the address may simply register again',
    ];

    /** Parts of a named table, or technical rows that a new installation writes itself. */
    public const array SILENT = [
        'page_translation', 'page_path', 'page_content', 'page_public_content', 'page_language_state', 'page_snapshot', 'page_category', 'page_tag',
        'content_block', 'content_block_text', 'content_language_state', 'content_snapshot', 'content_setting', 'content_upgrade_item',
        'blog_post_category', 'blog_post_tag', 'blog_post_translation', 'blog_term_translation', 'managed_page_catalog', 'public_address',
        'tree_key', 'tree_node', 'tree_root', 'tree_root_catalog', 'fixture_load', 'greeting_names',
        'app_session', 'customer_session', 'remember_device', 'password_reset_request', 'rate_limit_states', 'lock_keys',
        'messenger_messages', 'mail_content_erasure', 'doctrine_migration_versions',
    ];
    private const string FROM_SET = 'comes from the content set';

    public function __construct(private Connection $db, private RecordRows $rows)
    {
    }

    /** @return list<array{table: string, count: int, reason: string}> */
    public function named(): array
    {
        $left = [];

        foreach (array_intersect($this->tables(), array_keys(self::NAMED)) as $table) {
            $count = $this->rows->count($table);

            if ($count > 0) {
                $left[] = ['table' => $table, 'count' => $count, 'reason' => self::NAMED[$table]];
            }
        }

        return $left;
    }

    /**
     * @param list<string> $carried
     *
     * @return array<string, int> tables nobody declared (a build-out's own) and their rows
     */
    public function undeclared(array $carried): array
    {
        $counts = array_map(fn (OptionallyQualifiedName $name): int => (int) $this->db->fetchOne('SELECT COUNT(*) FROM ' . $name->toSQL($this->db->getDatabasePlatform())), $this->unknown($carried));

        return array_filter($counts, static fn (int $count): bool => 0 !== $count);
    }

    /**
     * @param list<string> $carried
     *
     * @return array<string, OptionallyQualifiedName> tables nobody declared, with and without rows
     */
    public function unknown(array $carried): array
    {
        return array_diff_key($this->names(), array_flip([...$carried, ...array_keys(self::TRANSLATED), ...array_keys(self::NAMED), ...self::SILENT]));
    }

    /** @return list<string> */
    public function tables(): array
    {
        return array_keys($this->names());
    }

    /**
     * Every table that holds rows of its own, so no view. A table outside the schema of the connection (PostgreSQL) has the schema in its
     * name: `shop.customer` is not our `customer`.
     *
     * @return array<string, OptionallyQualifiedName> by the name for the output
     */
    private function names(): array
    {
        $names = [];

        foreach ($this->introspected() as $name) {
            $schema = $name->getQualifier()?->getValue();
            $names[(null === $schema ? '' : $schema . '.') . $name->getUnqualifiedName()->getValue()] = $name;
        }
        ksort($names, \SORT_STRING);

        return $names;
    }

    /** @return list<OptionallyQualifiedName> */
    private function introspected(): array
    {
        // The schema filter hides tables without ORM mapping; here all of them count.
        $configuration = $this->db->getConfiguration();
        $filter = $configuration->getSchemaAssetsFilter();
        $configuration->setSchemaAssetsFilter(static fn (): bool => true);

        try {
            return $this->db->createSchemaManager()->introspectTableNames();
        } finally {
            $configuration->setSchemaAssetsFilter($filter);
        }
    }
}
