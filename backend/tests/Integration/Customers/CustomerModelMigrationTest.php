<?php

declare(strict_types=1);

namespace App\Tests\Integration\Customers;

use App\Core\Comment\Application\SubmitComment;
use App\Core\Comment\Infrastructure\CommentNotices;
use App\Core\Comment\Infrastructure\Persistence\CommentAccountData;
use App\Core\Comment\Infrastructure\Persistence\CommentCustomerSection;
use App\Core\Content\Application\CommentPosts;
use App\Core\Customers\Application\Person\PersonId;
use App\Core\Customers\Application\Person\Viewer;
use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Application\ModuleStates;
use App\Core\Shared\Infrastructure\Config\ModuleManifest;
use App\Tests\Support\RunsMigrations;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\DriverManager;
use Doctrine\Migrations\Exception\AbortMigration;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\Group;
use Psr\Log\NullLogger;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Uid\Uuid;
use Symfony\Component\Uid\UuidV7;

/**
 * The rows of #2506 become persons of customers (#2860; plan 31, R-31-118, R-31-140), on the selected engine and outside
 * DAMA's transaction, because the statements change tables.
 */
#[Group('critical')]
final class CustomerModelMigrationTest extends KernelTestCase
{
    use RunsMigrations;

    private const string MODEL = \DoctrineMigrations\Core\Version20261225233000::class;

    private const string AT = '2031-03-01 10:00:00';

    /** Children first. */
    private const array TABLES = ['customer_session', 'customer_account', 'customer_contact', 'customer_person', 'customer_address', 'customer'];

    private const string GUEST = '0190aaaa-0000-7000-8000-000000000001';

    private const string FULL = '0190aaaa-0000-7000-8000-000000000002';

    private const string TRASHED = '0190aaaa-0000-7000-8000-000000000003';

    private const string BILLING = '0190aaaa-0000-7000-8000-00000000ad01';

    private const string SHIPPING = '0190aaaa-0000-7000-8000-00000000ad02';

    public function testAPersonKeepsTheIdAndTheCustomerGetsOneOfItsOwn(): void
    {
        self::bootKernel();
        $db = DriverManager::getConnection(self::getContainer()->get(EntityManagerInterface::class)->getConnection()->getParams());

        foreach (self::TABLES as $table) {
            self::assertSame(0, (int) $db->fetchOne('SELECT COUNT(*) FROM ' . $table));
        }
        $shape = $this->shape($db);

        try {
            $this->migrate($db, self::MODEL, false);
            self::assertTrue($this->former($db));
            $this->formerRows($db);
            $account = $db->fetchAssociative('SELECT * FROM customer_account');
            self::assertIsArray($account);
            $comments = $db->fetchAllAssociative('SELECT * FROM post_comment ORDER BY id');
            self::assertSame([self::FULL, self::GUEST], array_column($comments, 'account_id'));
            $this->migrate($db, self::MODEL, true);
            $this->migrate($db, \DoctrineMigrations\Core\Version20261226173000::class, true);
            self::assertSame($shape, $this->shape($db), 'The way back and forth gives the same tables.');

            $persons = $db->fetchAllAssociativeIndexed('SELECT id, customer_id, email, first_name, last_name, locale, profile_source, shared_at, verified_at FROM customer_person ORDER BY id');
            $customers = array_map(strval(...), array_column($persons, 'customer_id'));
            self::assertSame([self::GUEST, self::FULL, self::TRASHED], array_keys($persons), 'The ledger, the comments and the owners of mails name these ids.');
            self::assertCount(3, array_unique($customers));

            foreach ($customers as $customer) {
                self::assertInstanceOf(UuidV7::class, Uuid::fromString($customer));
                self::assertArrayNotHasKey($customer, $persons, 'No customer has the id of a person.');
            }
            $names = array_map(static fn (array $person): array => array_values(array_diff_key($person, ['customer_id' => true, 'shared_at' => true, 'verified_at' => true])), $persons);
            self::assertSame([
                self::GUEST   => ['guest@example.org', null, null, 'de', 'staff'],
                self::FULL    => ['full@example.org', 'Ada', 'Lovelace', 'en', 'staff'],
                self::TRASHED => ['trash@example.org', 'Zoë', null, 'fr', 'customer'],
            ], $names);
            self::assertSame([null, self::AT, null], array_map($this->second(...), array_column($persons, 'shared_at')), 'What staff shared was the name.');
            self::assertSame([null, self::AT, null], array_map($this->second(...), array_column($persons, 'verified_at')));

            [$guest, $full, $trashed] = $customers;
            $rows = $db->fetchAllAssociativeIndexed('SELECT id, kind, company_name, vat_id, source, main_person_id, status, revision, default_billing_address_id, default_shipping_address_id, shared_at, trashed_at FROM customer');
            self::assertEquals([
                $guest   => ['kind' => 'person', 'company_name' => null, 'vat_id' => null, 'source' => 'staff', 'main_person_id' => self::GUEST, 'status' => 'active', 'revision' => 1, 'default_billing_address_id' => null, 'default_shipping_address_id' => null, 'shared_at' => null, 'trashed_at' => null],
                $full    => ['kind' => 'person', 'company_name' => null, 'vat_id' => null, 'source' => 'staff', 'main_person_id' => self::FULL, 'status' => 'active', 'revision' => 4, 'default_billing_address_id' => self::BILLING, 'default_shipping_address_id' => self::SHIPPING, 'shared_at' => null, 'trashed_at' => null],
                $trashed => ['kind' => 'person', 'company_name' => null, 'vat_id' => null, 'source' => 'customer', 'main_person_id' => self::TRASHED, 'status' => 'trash', 'revision' => 2, 'default_billing_address_id' => null, 'default_shipping_address_id' => null, 'shared_at' => null, 'trashed_at' => $db->fetchOne('SELECT trashed_at FROM customer WHERE id = ?', [$trashed])],
            ], $rows);
            self::assertSame(self::AT, $this->second($rows[$trashed]['trashed_at']));
            self::assertSame([self::BILLING => $full, self::SHIPPING => $full], $db->fetchAllKeyValue('SELECT id, customer_id FROM customer_address ORDER BY id'));
            self::assertSame([[$full, self::FULL, 'phone', '+49 2133 1', null, 'staff']], $db->fetchAllNumeric('SELECT customer_id, person_id, kind, value, label, source FROM customer_contact'));
            $moved = $db->fetchAssociative('SELECT * FROM customer_account');
            self::assertIsArray($moved);
            self::assertEquals(['person_id' => self::FULL] + array_diff_key($account, ['customer_id' => true]), $moved, 'Password, state and versions stay.');
            self::assertSame(0, (int) $db->fetchOne('SELECT COUNT(*) FROM customer_session'), 'A session of before names no person.');
            self::assertSame($comments, $db->fetchAllAssociative('SELECT * FROM post_comment ORDER BY id'), 'No comment is touched.');
            self::assertSame(
                [self::GUEST => ['Text of the guest'], self::FULL => ['Text of Ada'], self::TRASHED => [], $guest => [], $full => []],
                array_map(fn (string $id): array => $this->exported($db, $id), array_combine($ids = [self::GUEST, self::FULL, self::TRASHED, $guest, $full], $ids)),
                'Everybody exports the own comments and nobody those of another; no comment is found by the id of a customer.',
            );

            try {
                $this->migrate($db, self::MODEL, false);
                self::fail('The former tables cannot hold a company or a second person.');
            } catch (AbortMigration) {
                self::assertSame(3, (int) $db->fetchOne('SELECT COUNT(*) FROM customer_person'));
            }
        } finally {
            if ($this->former($db)) {
                $db->executeStatement('DELETE FROM customer_account');
                $db->executeStatement('UPDATE customer SET default_billing_address_id = NULL, default_shipping_address_id = NULL');
                $db->executeStatement('DELETE FROM customer_address');
                $db->executeStatement('DELETE FROM customer');
                $this->migrate($db, self::MODEL, true);
            }
            $db->executeStatement('UPDATE customer SET default_billing_address_id = NULL, default_shipping_address_id = NULL, main_person_id = NULL');
            $db->executeStatement('DELETE FROM post_comment');

            foreach (self::TABLES as $table) {
                $db->executeStatement('DELETE FROM ' . $table);
            }

            if (!$db->createSchemaManager()->introspectTableByUnquotedName('customer_person')->hasColumn('job_function')) {
                $this->migrate($db, \DoctrineMigrations\Core\Version20261226173000::class, true);
            }

            // Rebuilding customer drops its triggers. Keep the register and PostgreSQL functions.
            self::assertSame(2, $this->migrate($db, \DoctrineMigrations\Core\Version20261226160000::class, true, 'CREATE TRIGGER number_record_'));
            $db->close();
        }
    }

    private function formerRows(Connection $db): void
    {
        $dates = ['created_at' => self::AT, 'updated_at' => self::AT];

        foreach ([
            ['id' => self::GUEST, 'email' => 'guest@example.org', 'locale' => 'de', 'profile_source' => 'staff', 'status' => 'active', 'revision' => 1],
            ['id' => self::FULL, 'email' => 'full@example.org', 'first_name' => 'Ada', 'last_name' => 'Lovelace', 'phone' => '+49 2133 1', 'locale' => 'en', 'profile_source' => 'staff', 'shared_at' => self::AT, 'verified_at' => self::AT, 'status' => 'active', 'revision' => 4],
            ['id' => self::TRASHED, 'email' => 'trash@example.org', 'first_name' => 'Zoë', 'locale' => 'fr', 'profile_source' => 'customer', 'trashed_at' => self::AT, 'status' => 'trash', 'revision' => 2],
        ] as $row) {
            $db->insert('customer', $row + $dates);
        }

        foreach ([self::BILLING, self::SHIPPING] as $address) {
            $db->insert('customer_address', ['id' => $address, 'customer_id' => self::FULL, 'source' => 'staff', 'postal' => '{}'] + $dates);
        }
        $db->update('customer', ['default_billing_address_id' => self::BILLING, 'default_shipping_address_id' => self::SHIPPING], ['id' => self::FULL]);
        $db->insert('customer_account', ['id' => '0190aaaa-0000-7000-8000-00000000ac01', 'customer_id' => self::FULL, 'password_hash' => 'hash', 'status' => 'active', 'security_version' => 3, 'version' => 5, 'last_login_at' => self::AT, 'created_at' => self::AT]);

        foreach ([self::FULL => 'Text of Ada', self::GUEST => 'Text of the guest'] as $author => $text) {
            $db->insert('post_comment', [
                'id'          => 'comment-' . (self::FULL === $author ? 1 : 2), 'post_id' => 'post', 'post_title' => 'Post', 'locale' => 'en', 'author_kind' => 'customer', 'account_id' => $author,
                'author_name' => 'Name', 'message' => $text, 'content_hash' => hash('sha256', $text), 'status' => 'approved', 'created_at' => self::AT, 'status_at' => self::AT,
            ]);
        }
        $db->insert('customer_session', ['sess_id' => 'before', 'sess_data' => 'x', 'sess_lifetime' => 1, 'sess_time' => 1]);
    }

    /** @return list<string> the texts in the own export of a person, read by the code of the comments on this connection */
    private function exported(Connection $db, string $person): array
    {
        // Only the export is asked, which needs neither the form nor the notices.
        $submit = new \ReflectionClass(SubmitComment::class)->newInstanceWithoutConstructor();
        $notices = new \ReflectionClass(CommentNotices::class)->newInstanceWithoutConstructor();
        $modules = new ModuleGate(ModuleManifest::load(\dirname(__DIR__, 3) . '/config/modules.yaml', __FILE__ . '.absent'), self::createStub(ModuleStates::class), new NullLogger());
        $section = new CommentCustomerSection(new CommentAccountData($db, $submit, self::createStub(CommentPosts::class), $modules, $notices));

        return array_column([...$section->export(new PersonId($person), Viewer::Self, null)['comments']], 'text');
    }

    private function former(Connection $db): bool
    {
        return $db->createSchemaManager()->introspectTableByUnquotedName('customer')->hasColumn('email');
    }

    /** @return list<string> the statements that create the tables of this version */
    private function shape(Connection $db): array
    {
        $manager = $db->createSchemaManager();
        $statements = [];

        foreach (array_diff(self::TABLES, ['customer_session']) as $table) {
            $created = $db->getDatabasePlatform()->getCreateTableSQL($manager->introspectTableByUnquotedName($table));
            sort($created);
            array_push($statements, ...$created);
        }

        return $statements;
    }

    private function second(mixed $time): ?string
    {
        return null === $time ? null : substr((string) $time, 0, 19);
    }
}
