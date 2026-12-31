<?php

declare(strict_types=1);

namespace App\Tests\Integration\Fixtures;

use App\Core\Fixtures\FixtureSafety;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Schema\AbstractSchemaManager;
use Doctrine\DBAL\Schema\Name\OptionallyQualifiedName;
use Doctrine\DBAL\Schema\Name\UnqualifiedName;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\TestWith;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;

final class FixtureSafetyTablesTest extends KernelTestCase
{
    /** A mandatory foreign key path to a counted table must exist for every one of these. */
    private const array DEPENDENT = [
        'customer_account', 'customer_address', 'customer_contact', 'customer_person', 'legacy_customer', 'legacy_customer_address',
    ];

    /** The tables of the customer model and of the customer area, by their names. */
    private const string CUSTOMERS = '/^(?:legacy_)?customer(?:_|$)/D';

    /**
     * The tables both sign-ins share: a row belongs to an account of staff or of a customer by `user_id` and `entry`. They
     * have no foreign key, because the id is of one of two tables, so the schema cannot say what they hang on.
     */
    private const array OF_AN_ACCOUNT = ['invitation', 'password_reset_request', 'remember_device', 'reset_mail_record'];

    /** What neither counts nor hangs on a table that counts, each with its reason. */
    private const array NOT_COUNTED = [
        'app_session'                 => 'temporary staff sign-in state',
        'blog_post_category'          => 'editorial data of posts or terms',
        'blog_post_tag'               => 'editorial data of posts or terms',
        'blog_post_translation'       => 'editorial data of posts or terms',
        'blog_term_alias'             => 'editorial data of posts or terms',
        'blog_term_translation'       => 'editorial data of posts or terms',
        'contact_import_cursor'       => 'mailbox synchronisation position, not correspondence',
        'content'                     => 'editorial data, page and content count in v4',
        'content_block'               => 'editorial data, page and content count in v4',
        'content_block_text'          => 'editorial data, page and content count in v4',
        'content_language_state'      => 'editorial data, page and content count in v4',
        'content_setting'             => 'editorial data, page and content count in v4',
        'content_snapshot'            => 'editorial data, page and content count in v4',
        'content_upgrade_item'        => 'editorial data, page and content count in v4',
        'doctrine_migration_versions' => 'schema history',
        'greeting_names'              => 'sample greetings, not accounts',
        'lock_keys'                   => 'temporary locks',
        'mail_bounce_cursor'          => 'mailbox synchronisation position, not reports',
        'mail_newsletter_hold'        => 'global sending switch',
        'managed_page_catalog'        => 'catalogue revision',
        'media_folder'                => 'library structure, assets count separately',
        'messenger_messages'          => 'queued jobs, durable mail is in mail_intent',
        'module_settings'             => 'module configuration',
        'module_state'                => 'module activation switches',
        'navigation_entry'            => 'site navigation',
        'page'                        => 'editorial data, page and content count in v4',
        'page_category'               => 'editorial data, page and content count in v4',
        'page_content'                => 'editorial data, page and content count in v4',
        'page_language_state'         => 'editorial data, page and content count in v4',
        'page_path'                   => 'editorial data, page and content count in v4',
        'page_public_content'         => 'editorial data, page and content count in v4',
        'page_snapshot'               => 'editorial data, page and content count in v4',
        'page_tag'                    => 'editorial data, page and content count in v4',
        'page_translation'            => 'editorial data, page and content count in v4',
        'public_address'              => 'public route index',
        'rate_limit_states'           => 'temporary request limits',
        'tree_key'                    => 'navigation and taxonomy structure',
        'tree_node'                   => 'navigation and taxonomy structure',
        'tree_root'                   => 'navigation and taxonomy structure',
        'tree_root_catalog'           => 'navigation and taxonomy structure',
        'customer_number_counter'     => 'installed at 10000 even on an empty site, every issued number stays in the counted register',
        'customer_session'            => 'the session of a signed-in person: none without an account, and the next sign-in makes a new one',
        'invitation'                  => 'a link for an account: none without the account, which needs an `app_user` or a person of a customer',
        'password_reset_request'      => 'a link for an account: none without the account, which needs an `app_user` or a person of a customer',
        'remember_device'             => 'a device an account is signed in on: none without the account, and the next sign-in makes a new one',
        'reset_mail_record'           => 'the note that a reset mail went to an account: none without the account',
    ];

    #[TestWith(['v3'])]
    #[TestWith(['v4'])]
    public function testEveryTableCountsOrHangsOnOneThatCountsOrIsNamedWithItsReason(string $model): void
    {
        $container = self::getContainer();
        $counted = array_keys(new FixtureSafety($container->get(EntityManagerInterface::class), 'test', $model)->inspect()['counts']);
        $db = $container->get(Connection::class);
        // The schema filter hides the tables without ORM mapping, the customers among them; here all of them are asked.
        $configuration = $db->getConfiguration();
        $filter = $configuration->getSchemaAssetsFilter();
        $configuration->setSchemaAssetsFilter(static fn (): bool => true);

        try {
            $manager = $db->createSchemaManager();
            $tables = array_map(static fn (OptionallyQualifiedName $name): string => $name->getUnqualifiedName()->getValue(), $manager->introspectTableNames());
            self::assertNotContains('', $tables);
            $tables = array_values(array_filter($tables, static fn (string $name): bool => '' !== $name));
            $parents = array_combine($tables, array_map(fn (string $table): array => $this->requiredParents($manager, $table), $tables));
        } finally {
            $configuration->setSchemaAssetsFilter($filter);
        }
        sort($tables);
        $named = self::NOT_COUNTED;

        if ('v4' === $model) {
            unset($named['page'], $named['content']);
        }
        $expected = [...$counted, ...self::DEPENDENT, ...array_keys($named)];
        sort($expected);
        self::assertSame($expected, $tables, 'Classify every new table and remove stale decisions.');
        $decided = [];

        foreach ($tables as $table) {
            $decided[$table] = match (true) {
                \in_array($table, $counted, true)        => 'counts',
                $this->hangs($table, $parents, $counted) => 'hangs',
                isset($named[$table])                    => 'named',
                default                                  => 'undecided',
            };
        }
        self::assertSame(self::DEPENDENT, array_keys($decided, 'hangs', true));
        self::assertSame([], array_keys($decided, 'undecided', true));
        self::assertSame([], array_diff(array_keys($named), array_keys($decided, 'named', true)), 'A reason for a table that counts, hangs or is gone is out of date.');
        self::assertSame([
            'customer'                => 'counts',
            'customer_account'        => 'hangs',
            'customer_address'        => 'hangs',
            'customer_contact'        => 'hangs',
            'customer_number'         => 'counts',
            'customer_number_change'  => 'counts',
            'customer_number_counter' => 'named',
            'customer_person'         => 'hangs',
            'customer_registration'   => 'counts',
            'customer_session'        => 'named',
            'invitation'              => 'named',
            'legacy_customer'         => 'hangs',
            'legacy_customer_address' => 'hangs',
            'password_reset_request'  => 'named',
            'remember_device'         => 'named',
            'reset_mail_record'       => 'named',
        ], array_filter($decided, static fn (string $name): bool => 1 === preg_match(self::CUSTOMERS, $name) || \in_array($name, self::OF_AN_ACCOUNT, true), \ARRAY_FILTER_USE_KEY));
    }

    /**
     * The tables a row of this one cannot be without: those of its foreign keys whose columns are all required.
     *
     * @param AbstractSchemaManager<\Doctrine\DBAL\Platforms\AbstractPlatform> $manager
     * @param non-empty-string                                                 $name
     *
     * @return list<string>
     */
    private function requiredParents(AbstractSchemaManager $manager, string $name): array
    {
        $table = $manager->introspectTableByUnquotedName($name);
        $parents = [];

        foreach ($table->getForeignKeys() as $key) {
            $columns = array_map(static fn (UnqualifiedName $column): string => $column->getIdentifier()->getValue(), $key->getReferencingColumnNames());
            $parent = $key->getReferencedTableName()->getUnqualifiedName()->getValue();

            if ($parent !== $name && array_all($columns, static fn (string $column): bool => $table->getColumn($column)->getNotnull())) {
                $parents[] = $parent;
            }
        }

        return $parents;
    }

    /**
     * @param array<string, list<string>> $parents
     * @param list<string>                $counted
     * @param array<string, true>         $seen
     */
    private function hangs(string $table, array $parents, array $counted, array $seen = []): bool
    {
        foreach ($parents[$table] ?? [] as $parent) {
            if (\in_array($parent, $counted, true) || (!isset($seen[$parent]) && $this->hangs($parent, $parents, $counted, $seen + [$table => true]))) {
                return true;
            }
        }

        return false;
    }
}
