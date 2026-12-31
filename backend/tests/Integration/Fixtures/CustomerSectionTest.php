<?php

declare(strict_types=1);

namespace App\Tests\Integration\Fixtures;

use ApiPlatform\Metadata\Get;
use App\Core\CustomerAccount\Application\Registration;
use App\Core\CustomerAccount\Application\Registrations;
use App\Core\CustomerAccount\Application\RegistrationStatus;
use App\Core\Customers\Application\Person\CustomerId;
use App\Core\Customers\Application\Person\InvitationDeliveries;
use App\Core\Customers\Application\Person\People;
use App\Core\Customers\Application\Person\PersonInput;
use App\Core\Customers\Application\Person\PersonRecord;
use App\Core\Customers\Domain\Person\ContactDetail;
use App\Core\Customers\Infrastructure\ContentSet\CustomerSection;
use App\Core\Customers\Infrastructure\ContentSet\SetQaCustomers;
use App\Core\Customers\Infrastructure\Persistence\Person\DbalPeople;
use App\Core\Customers\Infrastructure\Persistence\Person\DirectoryRead;
use App\Core\Customers\Infrastructure\Persistence\Person\PersonPalette;
use App\Core\Fixtures\DemoActivity;
use App\Core\Fixtures\DemoSet;
use App\Core\Fixtures\QaVolumeActivity;
use App\Core\Fixtures\QaVolumePlan;
use App\Core\Fixtures\QaVolumeProgress;
use App\Core\Fixtures\V4SetRecords;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Identity\Domain\PlainPassword;
use App\Core\Mail\Application\ForgetMailRecords;
use App\Core\Shared\Application\AdminListWindow;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Application\ModuleStates;
use App\Core\Shared\Application\SetContext;
use App\Core\Shared\Application\Transaction;
use App\Core\Shared\Infrastructure\Session\SessionRows;
use App\Core\Shared\Module\ModuleRegistry;
use App\Core\Shared\Presentation\Api\PaletteProvider;
use App\Tests\Support\FixedClock;
use App\Tests\Support\QaVolumeSession;
use App\Tests\Support\StarterModules;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Platforms\PostgreSQLPlatform;
use Doctrine\DBAL\Platforms\SQLitePlatform;
use Doctrine\DBAL\Types\Types;
use Doctrine\ORM\EntityManagerInterface;
use Psr\Log\NullLogger;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Filesystem\Filesystem;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\RateLimiter\RateLimiterFactory;
use Symfony\Component\RateLimiter\Storage\InMemoryStorage;
use Symfony\Component\Security\Core\Authentication\Token\Storage\TokenStorage;
use Symfony\Component\Security\Core\Authentication\Token\UsernamePasswordToken;
use Symfony\Component\Security\Core\Authorization\AuthorizationCheckerInterface;
use Symfony\Component\Security\Core\User\InMemoryUser;
use Symfony\Component\Uid\Uuid;

/** The customers a content set brings (issue 2868), through the loader of the sets and the stores of both modules. */
final class CustomerSectionTest extends KernelTestCase
{
    use \App\Tests\Support\StaffAccounts;
    private const string DEMO = __DIR__ . '/../../../../fixtures/demo';

    /** Everything the list and the palette of customers read. */
    private const array DIRECTORY = ['customer', 'customer_person', 'customer_account', 'customer_contact', 'customer_address', 'customer_number', 'app_user'];

    private const array TABLES = ['customer', 'customer_person', 'customer_contact', 'customer_address', 'customer_account', 'customer_registration'];

    public function testTheAgencyBringsItsCustomersInEveryStateAndTakesThemAwayAgain(): void
    {
        $c = self::getContainer();
        $db = $c->get(Connection::class);
        $set = DemoSet::read(self::DEMO, 'web-agency');
        $activity = $c->get(DemoActivity::class);
        $activity->validate($set);
        $activity->load($set);

        self::assertSame([64, 64, 196, 71, 46, 6], $this->counts($db));
        self::assertSame(['company' => 33, 'person' => 31], $this->grouped($db, 'SELECT kind, COUNT(*) FROM customer GROUP BY kind'));
        self::assertSame(['active' => 61, 'trash' => 3], $this->grouped($db, 'SELECT status, COUNT(*) FROM customer GROUP BY status'));
        self::assertSame(['active' => 33, 'deactivated' => 4, 'invited' => 9], $this->grouped($db, 'SELECT status, COUNT(*) FROM customer_account GROUP BY status'));
        self::assertSame(['expired' => 2, 'pending' => 3, 'trash' => 1], $this->grouped($db, 'SELECT status, COUNT(*) FROM customer_registration GROUP BY status'));
        // Mail sent or too old, mail failed, and an invitation a deactivation took back.
        $invited = $db->fetchFirstColumn("SELECT id FROM customer_account WHERE status = 'invited' OR deactivated_from = 'invited'");
        $deliveries = array_count_values($c->get(InvitationDeliveries::class)->of($invited));
        ksort($deliveries);
        self::assertSame(['accepted' => 7, 'cancelled' => 1, 'failed' => 2], $deliveries);
        self::assertSame(4, (int) $db->fetchOne("SELECT COUNT(*) FROM invitation WHERE purpose = 'invite' AND token_hash LIKE 'set:%' AND expires_at < ?", [$c->get(Clock::class)->now()], [Types::DATETIME_IMMUTABLE]));
        self::assertSame(10, (int) $db->fetchOne("SELECT COUNT(*) FROM mail_intent WHERE occasion = 'account-invitation' AND role = 'customer' AND record_id IN (SELECT id FROM invitation)"));

        // Nobody signs in and no link works: no password matches, and no token leads to a mark.
        self::assertSame(['*'], $db->fetchFirstColumn('SELECT DISTINCT password_hash FROM customer_account WHERE password_hash IS NOT NULL'));
        self::assertFalse($c->get(PasswordHasher::class)->verify('*', PlainPassword::fromString('no password fits')));
        self::assertSame(0, (int) $db->fetchOne("SELECT COUNT(*) FROM customer_registration WHERE token_hash IS NOT NULL AND token_hash NOT LIKE 'set:%'"));
        self::assertSame(0, (int) $db->fetchOne('SELECT COUNT(*) FROM customer_session'));

        // The trash came last, as with staff: the accounts were written while the customer was active.
        $trashed = $c->get(People::class)->find(new CustomerId($set->uuid('customer', 'paula-engbers')));
        self::assertSame('trash', $trashed?->customer->status->value);
        self::assertSame('deactivated', $trashed?->account);
        self::assertSame('Hotel und Restaurant Uferkrone Dormagen Betriebs- und Verwaltungsgesellschaft mbH & Co. KG', $c->get(People::class)->find(new CustomerId($set->uuid('customer', 'uferkrone-dormagen')))?->name());
        self::assertSame('rk1987@example.com', $c->get(People::class)->find(new CustomerId($set->uuid('customer', 'ohne-namen')))?->name());

        // A contact person staff know by family name and telephone only: no address, so no account, and still the person of the company.
        $known = $db->fetchAssociative('SELECT p.id, p.last_name, c.main_person_id, c.company_name FROM customer_person p JOIN customer c ON c.id = p.customer_id WHERE p.email IS NULL');
        self::assertIsArray($known);
        self::assertSame(['Lattenkamp', 'Dachdeckerei Lattenkamp GmbH', $known['id']], [$known['last_name'], $known['company_name'], $known['main_person_id']]);
        self::assertSame(0, (int) $db->fetchOne('SELECT COUNT(*) FROM customer_account WHERE person_id = ?', [$known['id']]));
        self::assertSame(['mobile'], $db->fetchFirstColumn('SELECT kind FROM customer_contact WHERE person_id = ?', [$known['id']]));
        // Nobody changed hands, and one customer stands one below the limit of contact details (R-31-119).
        self::assertSame(0, (int) $db->fetchOne('SELECT COUNT(*) FROM customer_person WHERE held_since IS NOT NULL'));
        self::assertSame(ContactDetail::LIMIT - 1, (int) $db->fetchOne('SELECT COUNT(*) FROM customer_contact WHERE customer_id = ?', [$set->uuid('customer', 'uferkrone-dormagen')]));

        // What the set owns is known by its receipts, and an edit of staff survives the next load.
        $ownership = new V4SetRecords($db, 'ac');
        $owned = $ownership->read($set);
        self::assertSame($set->uuid('customer', 'mara-feld'), $owned[$ownership->key($set, '20', $set->uuid('customer', 'mara-feld'))] ?? null);
        self::assertSame($set->uuid('customer-registration', 'nele-asbeck'), $owned[$ownership->key($set, '21', $set->uuid('customer-registration', 'nele-asbeck'))] ?? null);
        $db->executeStatement("UPDATE customer SET company_name = 'Changed by staff' WHERE id = ?", [$set->uuid('customer', 'radwerk-speichenhof')]);
        $activity->load($set);
        self::assertSame([64, 64, 196, 71, 46, 6], $this->counts($db));
        self::assertSame(1, (int) $db->fetchOne("SELECT COUNT(*) FROM customer WHERE company_name = 'Changed by staff'"));

        $numbers = static fn (): array => $db->fetchAllKeyValue("SELECT owner_id, issued FROM customer_number WHERE origin = 'record' ORDER BY owner_id");
        $bookshop = $set->uuid('customer', 'buchhandlung-zollernfeld');
        $old = $numbers()[$bookshop];
        $db->executeStatement('UPDATE customer_number SET origin = NULL, owner_id = NULL WHERE issued = ?', [$old]);
        $db->insert('customer_number', ['issued' => 'SHOP-42', 'origin' => 'record', 'owner_id' => $bookshop]);
        $db->insert('customer_number_change', ['previous_number' => $old, 'next_number' => 'SHOP-42', 'owner_id' => $bookshop, 'origin' => 'record', 'changed_at' => '2031-02-01 10:00:00']);
        $original = $numbers();
        self::assertCount(64, array_unique($original));
        self::assertEqualsCanonicalizing(['Buchhaltung', 'Einkauf', 'Geschäftsführung'], $db->fetchFirstColumn('SELECT job_function FROM customer_person WHERE customer_id = ?', [$set->uuid('customer', 'buchhandlung-zollernfeld')]));
        // `--overwrite` restores the customer of the file, with the same ids.
        $activity->load($set, true);
        self::assertSame($original, $numbers());
        self::assertSame($old, $db->fetchOne("SELECT previous_number FROM customer_number_change WHERE next_number = 'SHOP-42'"));
        self::assertSame([64, 64, 196, 71, 46, 6], $this->counts($db));
        self::assertSame('Radwerk Speichenhof GmbH', $db->fetchOne('SELECT company_name FROM customer WHERE id = ?', [$set->uuid('customer', 'radwerk-speichenhof')]));

        $activity->remove($set);
        self::assertSame([0, 0, 0, 0, 0, 0], $this->counts($db));
        self::assertSame(0, (int) $db->fetchOne("SELECT COUNT(*) FROM invitation WHERE token_hash LIKE 'set:%'"));
        self::assertSame(0, (int) $db->fetchOne("SELECT COUNT(*) FROM mail_intent WHERE occasion = 'account-invitation'"));
    }

    /** One test for all of them: the letters that no engine folds like another (issue 2868, point 8). */
    public function testNamesWithAccentsAreFoundByTheListAndByThePaletteHoweverTheyAreTyped(): void
    {
        $c = self::getContainer();
        $db = $c->get(Connection::class);
        $set = DemoSet::read(self::DEMO, 'web-agency');
        $c->get(DemoActivity::class)->load($set);
        $people = $c->get(People::class);
        $palette = $this->palette($db);
        $window = AdminListWindow::read(['page' => '1', 'size' => '50'], 50);
        self::assertInstanceOf(AdminListWindow::class, $window);
        $missed = [];

        foreach (['Élodie' => 'atelier-eclat-de-quai', 'Łukasz' => 'pracownia-zolty-dzban', 'Żółty Dzban' => 'pracownia-zolty-dzban', 'São' => 'weinkontor-sao-leandro', 'Åberg' => 'linnea-aberg'] as $name => $key) {
            $id = $set->uuid('customer', $key);

            foreach ([$name, mb_strtolower($name), mb_strtoupper($name), (string) \Normalizer::normalize($name, \Normalizer::FORM_D)] as $typed) {
                $listed = array_map(static fn (PersonRecord $record): string => $record->customer->id, $people->page($window, $typed, '', '', '', 'name', 'asc')['items']);

                if (!\in_array($id, $listed, true)) {
                    $missed[] = 'list: ' . $typed;
                }

                if (!\in_array('/customers/' . $id, $palette($typed), true)) {
                    $missed[] = 'palette: ' . $typed;
                }
            }
        }
        self::assertSame([], $missed, 'On ' . $db->getDatabasePlatform()::class);
    }

    public function testACustomerOutsideTheSetKeepsItsAddressAndTheSetIsRefusedBeforeItWrites(): void
    {
        $c = self::getContainer();
        $db = $c->get(Connection::class);
        $files = new Filesystem();
        $root = __DIR__ . '/../../../var/customer-section-' . bin2hex(random_bytes(6));
        $customer = static fn (string $id, string $email): array => ['id' => $id, 'kind' => 'person', 'daysAgo' => 3, 'persons' => [['email' => $email, 'firstName' => "Jose\u{0301}", 'locale' => 'en']]];

        try {
            $files->dumpFile($root . '/first/set.json', '{"name":"first","receipt":"demo-first-v1"}');
            $files->dumpFile($root . '/first/customers.json', json_encode(['customers' => [$customer('one', 'one@example.org'), $customer('two', 'two@example.org')]], \JSON_THROW_ON_ERROR));
            $files->dumpFile($root . '/second/set.json', '{"name":"second","receipt":"demo-second-v1"}');
            $files->dumpFile($root . '/second/customers.json', json_encode(['customers' => [$customer('fresh', 'fresh@example.org'), $customer('other', 'two@example.org')]], \JSON_THROW_ON_ERROR));
            $activity = $c->get(DemoActivity::class);
            $activity->load(DemoSet::read($root, 'first'));
            self::assertSame('José', $db->fetchOne("SELECT first_name FROM customer_person WHERE email = 'one@example.org'"));
            self::assertSame(2, $this->counts($db)[0]);

            try {
                $activity->load(DemoSet::read($root, 'second'));
                self::fail('The address of a customer outside the set was taken.');
            } catch (\InvalidArgumentException $refused) {
                self::assertSame('Invalid customers.json: customer "other", persons[0].email is the address of a customer that is not of this set.', $refused->getMessage());
            }
            self::assertSame(2, $this->counts($db)[0]);

            $legacy = self::staff('fresh@example.org', profiles: [\App\Core\Identity\Domain\Profile::Customer]);
            $before = $db->fetchAllKeyValue('SELECT issued, owner_id FROM customer_number ORDER BY issued');

            try {
                $activity->load(DemoSet::read($root, 'second'), true);
                self::fail('A fixture must not claim the address of an existing account.');
            } catch (\InvalidArgumentException $refused) {
                self::assertStringContainsString('existing customer account', $refused->getMessage());
            }
            self::assertContains($legacy, $before);
            self::assertSame($before, $db->fetchAllKeyValue('SELECT issued, owner_id FROM customer_number ORDER BY issued'));
            // A later revision of the set without one customer: pruning takes that one and nothing else.
            $files->dumpFile($root . '/first/customers.json', json_encode(['customers' => [$customer('one', 'one@example.org')]], \JSON_THROW_ON_ERROR));
            $activity->prune(DemoSet::read($root, 'first'));
            self::assertSame(['one@example.org'], $db->fetchFirstColumn('SELECT email FROM customer_person'));
            $files->remove($root . '/first/customers.json');
            $activity->prune(DemoSet::read($root, 'first'));
            self::assertSame(0, $this->counts($db)[0]);
        } finally {
            $files->remove($root);
        }
    }

    /** Review round 1 of issue 2868: the check asked only who holds an address as a customer, not who registered with it. */
    public function testAnAddressSomebodyElseRegisteredWithIsNotTakenAndTheSetIsRefusedBeforeItWrites(): void
    {
        $c = self::getContainer();
        $db = $c->get(Connection::class);
        $files = new Filesystem();
        $root = __DIR__ . '/../../../var/customer-section-' . bin2hex(random_bytes(6));
        $customer = static fn (string $id, string $email): array => ['id' => $id, 'kind' => 'person', 'daysAgo' => 3, 'persons' => [['email' => $email, 'locale' => 'en']]];
        $registration = static fn (string $id, string $email): array => ['id' => $id, 'email' => $email, 'locale' => 'en', 'state' => 'pending', 'daysAgo' => 1];
        $write = static function (string $set, array $customers, array $registrations) use ($files, $root): void {
            $files->dumpFile($root . '/' . $set . '/set.json', '{"name":"' . $set . '","receipt":"demo-' . $set . '-v1"}');
            $files->dumpFile($root . '/' . $set . '/customers.json', json_encode(['customers' => $customers, 'registrations' => $registrations], \JSON_THROW_ON_ERROR));
        };

        try {
            $activity = $c->get(DemoActivity::class);
            // One registration of another set, and one that no set brought: a visitor typed the address in.
            $write('first', [], [$registration('waits', 'waits@example.org')]);
            $activity->load(DemoSet::read($root, 'first'));
            $visitor = $this->visitorRegisters('visitor@example.org');
            $before = [$this->counts($db), $db->fetchAllAssociative('SELECT id, email, status, token_hash FROM customer_registration ORDER BY email')];
            self::assertSame([0, 0, 0, 0, 0, 2], $before[0]);

            foreach (['waits@example.org', 'visitor@example.org'] as $taken) {
                $write('second', [$customer('fresh', 'fresh@example.org'), $customer('taker', $taken)], []);
                $second = DemoSet::read($root, 'second');

                foreach ([false, true] as $overwrite) {
                    try {
                        $activity->validate($second);
                        $activity->load($second, $overwrite);
                        self::fail('The address of a registration that is not of the set was taken: ' . $taken);
                    } catch (\InvalidArgumentException $refused) {
                        self::assertSame('Invalid customers.json: customer "taker", persons[0].email is the address of a registration that is not of this set.', $refused->getMessage());
                    }
                    self::assertSame($before, [$this->counts($db), $db->fetchAllAssociative('SELECT id, email, status, token_hash FROM customer_registration ORDER BY email')], $taken);
                }
            }
            self::assertSame($visitor, $db->fetchOne("SELECT id FROM customer_registration WHERE email = 'visitor@example.org'"));

            // A later revision of the same set may turn its own registration into a customer: the receipts know it as the set's.
            $write('first', [$customer('waits', 'waits@example.org')], []);
            $first = DemoSet::read($root, 'first');
            $activity->validate($first);
            $activity->load($first, true);
            $activity->prune($first);
            self::assertSame(['waits@example.org'], $db->fetchFirstColumn('SELECT email FROM customer_person'));
            self::assertSame(['visitor@example.org'], $db->fetchFirstColumn('SELECT email FROM customer_registration'));
        } finally {
            $files->remove($root);
        }
    }

    /** Review round 1 of issue 2868: the removal of a customer of the set erased every registration of the address of its person. */
    public function testARegistrationSomebodyElseMadeStaysWhenTheSetTakesItsCustomersAway(): void
    {
        $c = self::getContainer();
        $db = $c->get(Connection::class);
        $files = new Filesystem();
        $root = __DIR__ . '/../../../var/customer-section-' . bin2hex(random_bytes(6));
        $customer = static fn (string $id): array => ['id' => $id, 'kind' => 'person', 'daysAgo' => 3, 'persons' => [['email' => $id . '@example.org', 'locale' => 'en']]];
        $own = ['id' => 'own', 'email' => 'own@example.org', 'locale' => 'en', 'state' => 'pending', 'daysAgo' => 1];
        $write = static function (array $customers) use ($files, $root, $own): void {
            $files->dumpFile($root . '/first/customers.json', json_encode(['customers' => $customers, 'registrations' => [$own]], \JSON_THROW_ON_ERROR));
        };
        $foreign = static fn (): array => $db->fetchAllAssociative("SELECT id, email, status, token_hash FROM customer_registration WHERE email <> 'own@example.org' ORDER BY email");

        try {
            $files->dumpFile($root . '/first/set.json', '{"name":"first","receipt":"demo-first-v1"}');
            $write([$customer('one'), $customer('two'), $customer('three')]);
            $activity = $c->get(DemoActivity::class);
            $activity->load(DemoSet::read($root, 'first'));
            // After the load a visitor registers with the address of each customer; the customers have no account, so it waits.
            $ids = array_map($this->visitorRegisters(...), ['one@example.org', 'three@example.org', 'two@example.org']);
            $before = $foreign();
            self::assertSame($ids, array_column($before, 'id'));
            self::assertSame([3, 3, 0, 0, 0, 4], $this->counts($db));

            // `--overwrite` restores the customers of the file, and what somebody else registered is as it was.
            $db->executeStatement("UPDATE customer_person SET first_name = 'Changed' WHERE email = 'one@example.org'");
            $activity->load(DemoSet::read($root, 'first'), true);
            self::assertNull($db->fetchOne("SELECT first_name FROM customer_person WHERE email = 'one@example.org'"));
            self::assertSame([$before, [3, 3, 0, 0, 0, 4]], [$foreign(), $this->counts($db)]);

            // Pruning takes the customer that left the file, and not the registration with its address.
            $write([$customer('one'), $customer('three')]);
            $activity->prune(DemoSet::read($root, 'first'));
            self::assertSame(['one@example.org', 'three@example.org'], $db->fetchFirstColumn('SELECT email FROM customer_person ORDER BY email'));
            self::assertSame($before, $foreign());

            // The removal of the set takes its customers and its own registration, and nothing else.
            $activity->remove(DemoSet::read($root, 'first'));
            self::assertSame([0, 0, 0, 0, 0, 3], $this->counts($db));
            self::assertSame($before, $foreign());
        } finally {
            $files->remove($root);
        }
    }

    /** Review round 1 of issue 2868: `[]` at the root or `null` as the list was read as "no customers", and the next load pruned them. */
    public function testAFileOfAnotherShapeChangesNeitherRowsNorReceipts(): void
    {
        $c = self::getContainer();
        $db = $c->get(Connection::class);
        $files = new Filesystem();
        $root = __DIR__ . '/../../../var/customer-section-' . bin2hex(random_bytes(6));
        $customer = static fn (string $id): array => ['id' => $id, 'kind' => 'person', 'daysAgo' => 3, 'persons' => [['email' => $id . '@example.org', 'locale' => 'en']]];
        $registration = ['id' => 'late', 'email' => 'late@example.org', 'locale' => 'en', 'state' => 'pending', 'daysAgo' => 1];

        try {
            $files->dumpFile($root . '/first/set.json', '{"name":"first","receipt":"demo-first-v1"}');
            $files->dumpFile($root . '/first/customers.json', json_encode(['customers' => [$customer('one'), $customer('two')], 'registrations' => [$registration]], \JSON_THROW_ON_ERROR));
            $activity = $c->get(DemoActivity::class);
            $set = DemoSet::read($root, 'first');
            $activity->load($set);
            $ownership = new V4SetRecords($db, 'ac');
            $before = [$this->counts($db), $ownership->read($set)];
            self::assertSame([2, 2, 0, 0, 0, 1], $before[0]);
            self::assertCount(3, $before[1]);

            foreach (['[]', 'null', '{"customers":null}', '{"customers":{},"registrations":[]}', '{"customers":[],"registrations":null}'] as $slip) {
                $files->dumpFile($root . '/first/customers.json', $slip);

                try {
                    $read = DemoSet::read($root, 'first');
                    $activity->load($read, true);
                    $activity->prune($read);
                    self::fail('The slip was read as a set without customers: ' . $slip);
                } catch (\InvalidArgumentException $refused) {
                    self::assertStringStartsWith('Invalid customers.json: the file, ', $refused->getMessage(), $slip);
                }
                self::assertSame($before, [$this->counts($db), $ownership->read($set)], $slip);
            }
        } finally {
            $files->remove($root);
        }
    }

    public function testCancelledDirectoryReadRestoresThePostgresPlannerScope(): void
    {
        $db = self::createMock(Connection::class);
        $db->method('getDatabasePlatform')->willReturn(new PostgreSQLPlatform());
        $db->expects(self::once())->method('beginTransaction');
        $db->expects(self::once())->method('rollBack');
        $settings = [];
        $db->method('executeStatement')->willReturnCallback(static function (string $sql) use (&$settings): int {
            $settings[] = $sql;

            return 0;
        });

        $this->expectException(\RuntimeException::class);
        $this->expectExceptionMessageIs('cancelled');
        DirectoryRead::rows($db, static function () use (&$settings): array {
            self::assertSame(['SET LOCAL enable_nestloop = off', 'SET LOCAL jit = off'], $settings);

            throw new \RuntimeException('cancelled');
        });
    }

    public function testTheQaVolumeBringsTwoThousandCustomersOnceAndTheListStaysQuick(): void
    {
        $c = self::getContainer();
        $em = $c->get(EntityManagerInterface::class);
        $db = $em->getConnection();
        $plan = new QaVolumePlan(new FixedClock()->now());
        $progress = new QaVolumeProgress($em, $c->get(Transaction::class), static function (): void {});
        $tables = implode(', ', self::DIRECTORY);
        $platform = $db->getDatabasePlatform();

        if ($platform instanceof PostgreSQLPlatform) {
            $db->executeStatement("SET LOCAL statement_timeout = '120s'");
            $db->executeStatement('ANALYZE ' . $tables);
        } elseif ($platform instanceof SQLitePlatform) {
            foreach (self::DIRECTORY as $table) {
                $db->executeStatement('ANALYZE ' . $table);
            }
        } else {
            // ANALYZE TABLE implicitly commits. Keep it outside the test transaction.
            $maintenance = \Doctrine\DBAL\DriverManager::getConnection($db->getParams());
            $maintenance->fetchAllAssociative('ANALYZE TABLE ' . $tables);
            $maintenance->close();
        }
        $this->loading($db, static function () use ($c, $em, $plan, $progress): void {
            QaVolumeSession::start($progress, $plan, $em);
            $c->get(QaVolumeActivity::class)->load($plan, $progress);
        });

        self::assertSame('complete', $progress->state(QaVolumePlan::OWNER . ':activity:customers'));
        self::assertSame(2000, (int) $db->fetchOne("SELECT COUNT(*) FROM customer_number WHERE origin = 'record'"));
        self::assertCount(200, $db->fetchFirstColumn('SELECT customer_id FROM customer_person GROUP BY customer_id HAVING COUNT(*) = 3'));
        self::assertSame([2000, 2200, 3000, 2001, 0, 0], $this->counts($db));
        self::assertSame(['company' => 1000, 'person' => 1000], $this->grouped($db, 'SELECT kind, COUNT(*) FROM customer GROUP BY kind'));
        self::assertSame(['active' => 1920, 'trash' => 80], $this->grouped($db, 'SELECT status, COUNT(*) FROM customer GROUP BY status'));
        self::assertSame(200, (int) $db->fetchOne('SELECT COUNT(*) FROM customer WHERE main_person_id IS NULL'));
        self::assertSame(500, (int) $db->fetchOne('SELECT COUNT(*) FROM customer WHERE vat_id IS NOT NULL'));
        self::assertSame($plan->uuid('customer', '7'), $db->fetchOne("SELECT customer_id FROM customer_person WHERE email = 'qa-volume-v1-customer-7@example.invalid'"));

        // The two customers a tester gives a sign-in (docs/customer-account.md): a private one, and a company with one person and
        // two contact details. Both are active and have an address to grant to.
        $shape = static fn (string $n): array => array_map(strval(...), (array) $db->fetchNumeric(
            'SELECT c.kind, c.status, (SELECT COUNT(*) FROM customer_person p WHERE p.customer_id = c.id AND p.email = ?), (SELECT COUNT(*) FROM customer_contact d WHERE d.customer_id = c.id) FROM customer c WHERE c.id = ?',
            ['qa-volume-v1-customer-' . $n . '@example.invalid', $plan->uuid('customer', $n)],
        ));
        self::assertSame([['person', 'active', '1', '1'], ['company', 'active', '1', '2']], [$shape('1'), $shape('2')]);

        if (!$platform instanceof PostgreSQLPlatform && !$platform instanceof SQLitePlatform) {
            $previous = (float) $db->fetchOne('SELECT @@SESSION.max_statement_time');
            $db->executeStatement('SET SESSION max_statement_time = 120');
        }

        try {
            $this->measureDirectory($db, 1, false, true);
            $db->beginTransaction();

            try {
                $db->insert('app_user', [
                    'id'               => $plan->uuid('legacy', '1'), 'email' => 'legacy-volume@example.invalid',
                    'profiles'         => '["ROLE_CUSTOMER"]', 'status' => 'active', 'locale' => 'en',
                    'security_version' => 1, 'created_at' => '2026-01-01 00:00:00',
                ]);
                $this->measureDirectory($db, 1, true, false);
                $section = new CustomerSection($em);
                $ctx = new SetContext(QaVolumePlan::OWNER, SetContext::QA_ACTIVITY, $plan->anchor, $plan->uuid(...));
                $inventory = $plan->inventories()['customer'];

                for ($batch = 1; $batch <= 4; ++$batch) {
                    $rows = [];

                    foreach ($inventory as $index => $entry) {
                        $n = 2000 * $batch + $index + 1;
                        $entry['key'] = QaVolumePlan::OWNER . ':customer:' . $n;
                        $entry['id'] = $plan->uuid('customer', (string) $n);

                        if (isset($entry['data']['address'])) {
                            $entry['data']['address'] = "volume-$n@example.invalid";
                        }
                        $rows[] = $entry;
                    }
                    $this->loading($db, static fn () => $section->load(new SetQaCustomers($rows), $ctx));
                }
                // Exercise a populated account join too. Half the records are private, one in 25 is trashed.
                $db->executeStatement("INSERT INTO customer_account (id, person_id, status, security_version, version, created_at) SELECT main_person_id, main_person_id, 'active', 1, 1, created_at FROM customer WHERE kind = 'person' AND status = 'active'");
                $this->measureDirectory($db, 5, true, true, 4800);
            } finally {
                $db->rollBack();
            }
        } finally {
            if (isset($previous)) {
                $db->executeStatement('SET SESSION max_statement_time = ' . $previous);
            }
        }

        // A second run refills nothing: a customer staff removed stays away.
        $db->executeStatement('DELETE FROM customer WHERE id = ?', [$plan->uuid('customer', '7')]);
        $c->get(QaVolumeActivity::class)->load($plan, $progress);
        self::assertSame(1999, $this->counts($db)[0]);
    }

    /**
     * PostgreSQL keeps the plan of a foreign key for the session. This test holds the statistics of empty tables, so that
     * plan reads the whole table for each row, and 10,000 customers took 34 minutes on the slowest runner (issue 3034).
     * With a plan for each check it sees how large the table is by now. The reads that are measured keep the default.
     *
     * @param \Closure(): void $load
     */
    private function loading(Connection $db, \Closure $load): void
    {
        if (!$db->getDatabasePlatform() instanceof PostgreSQLPlatform) {
            $load();

            return;
        }
        $db->executeStatement('SET LOCAL plan_cache_mode = force_custom_plan');
        $load();
        $db->executeStatement('SET LOCAL plan_cache_mode = auto');
    }

    /** @param list<array{string, array<mixed>, array<mixed>, mixed}> $queries each with the planner setting it ran with */
    private static function plans(Connection $db, array $queries, bool $verify = false): string
    {
        $reason = '';
        $prefix = $db->getDatabasePlatform() instanceof SQLitePlatform ? 'EXPLAIN QUERY PLAN ' : 'EXPLAIN ';

        foreach ($queries as $index => [$sql, $params, $types, $nested]) {
            $explain = static fn (): array => $db->fetchAllNumeric($prefix . $sql, $params, $types);
            $rows = 'off' === $nested ? DirectoryRead::rows($db, $explain) : $explain();

            if ($verify && 0 === $index) {
                self::assertPersonCountPlan($db, $rows);
            } elseif ($verify && $db->getDatabasePlatform() instanceof PostgreSQLPlatform && \is_array($params['ids'] ?? null) && 1 < \count($params['ids'])) {
                // With statistics of empty tables a nested loop reads all contact details once for each person on the page. For a
                // single customer the key is a constant: there is no other join, and one customer is no work.
                self::assertStringNotContainsString('Nested Loop', implode("\n", array_map(static fn (array $row): string => implode(' ', $row), $rows)), 'The lookup of the persons runs without DirectoryRead.');
            }
            $reason .= "\nEXPLAIN\n" . implode("\n", array_map(static fn (array $row): string => implode(' ', $row), array_slice($rows, 0, 60)));
        }

        return $reason;
    }

    /**
     * SQLite counts no rows, its plan only names the steps. A step behind another one or below a correlated subquery runs once
     * for each row before it: there it has to seek by an id, and an automatic index would be built anew each time. A plan without a
     * step to judge fails.
     *
     * @param list<array<mixed>> $rows
     */
    private static function assertSqliteReadsOnce(array $rows): void
    {
        $plan = implode("\n", array_map(static fn (array $row): string => implode(' ', $row), $rows));
        $repeated = $before = [];
        $judged = 0;

        foreach ($rows as [$id, $parent, , $step]) {
            $inside = $repeated[$parent] ?? false;
            $repeated[$id] = $inside || str_starts_with($step, 'CORRELATED');

            if (1 !== preg_match('/^(?:SCAN(?! CONSTANT ROW)|SEARCH|MULTI-INDEX OR)\b/', $step)) {
                continue;
            }
            ++$judged;

            if ($inside || isset($before[$parent])) {
                self::assertMatchesRegularExpression('/^SEARCH .*\([^)]*\b\w*id=\?/', $step, "This step reads all rows again for each row before it.\n$plan");
            }

            if ($inside) {
                self::assertStringNotContainsString('AUTOMATIC', $step, "This step builds its index again for each row before it.\n$plan");
            }

            // The totals of the list are a single row.
            if ('SCAN totals' !== $step) {
                $before[$parent] = true;
            }
        }
        self::assertGreaterThan(0, $judged, "The plan names no step to judge.\n$plan");
    }

    /**
     * The rows that the busiest step of the queries reads or throws away, over all its loops: the same number on
     * every machine. For PostgreSQL and MariaDB; SQLite does not count.
     *
     * @param list<array{string, array<mixed>, array<mixed>, mixed}> $queries
     */
    private static function mostRowsRead(Connection $db, array $queries): int
    {
        $platform = $db->getDatabasePlatform();
        $most = 0;

        foreach ($queries as [$sql, $params, $types, $nested]) {
            $explain = static fn (): array => $db->fetchFirstColumn(($platform instanceof PostgreSQLPlatform ? 'EXPLAIN (ANALYZE, FORMAT JSON) ' : 'ANALYZE FORMAT=JSON ') . $sql, $params, $types);
            $plan = (string) ('off' === $nested ? DirectoryRead::rows($db, $explain) : $explain())[0];
            $most = max($most, $platform instanceof PostgreSQLPlatform ? self::mostRowsOf(json_decode($plan, true, flags: \JSON_THROW_ON_ERROR)) : 0);

            // MariaDB writes the constants of a condition with bare quotation marks, which is no JSON.
            preg_match_all('/"table_name": "[^"]+".*?"r_loops": ([\d.]+),.*?"r_rows": ([\d.]+|null)/s', $plan, $steps, \PREG_SET_ORDER);

            foreach ($steps as [, $loops, $rows]) {
                $most = max($most, (int) round((float) $loops * (float) $rows));
            }
        }

        return $most;
    }

    /** A step of PostgreSQL and those below it. */
    private static function mostRowsOf(mixed $step): int
    {
        if (!is_array($step)) {
            return 0;
        }
        $read = isset($step['Relation Name']) ? $step['Actual Rows'] + ($step['Rows Removed by Filter'] ?? 0) : 0;
        $rows = ($read + ($step['Rows Removed by Join Filter'] ?? 0)) * ($step['Actual Loops'] ?? 0);

        return max((int) round($rows), 0, ...array_map(self::mostRowsOf(...), array_values($step)));
    }

    /**
     * Totals and substring searches can read all owners. The correlated person count
     * must seek by customer for each owner on the page, never scan all people per row.
     *
     * @param list<array<mixed>> $rows
     */
    private static function assertPersonCountPlan(Connection $db, array $rows): void
    {
        $platform = $db->getDatabasePlatform();
        $plan = implode("\n", array_map(static fn (array $row): string => implode(' ', $row), $rows));

        if ($platform instanceof SQLitePlatform) {
            self::assertMatchesRegularExpression('/SEARCH cp USING .*INDEX .*\(customer_id=\?/', $plan);
            self::assertDoesNotMatchRegularExpression('/SCAN cp\b/', $plan);
        } elseif ($platform instanceof PostgreSQLPlatform) {
            self::assertMatchesRegularExpression('/(?:Index(?: Only)? Scan .* on|Bitmap Heap Scan on) customer_person cp\b/', $plan);
            self::assertDoesNotMatchRegularExpression('/Seq Scan on customer_person cp\b/', $plan);
        } else {
            $counts = array_filter($rows, static fn (array $row): bool => 'cp' === $row[2]);
            self::assertNotEmpty($counts, $plan);

            foreach ($counts as $row) {
                self::assertContains($row[3], ['ref', 'eq_ref', 'range'], $plan);
                self::assertNotEmpty($row[5], $plan);
            }
        }
    }

    private function measureDirectory(Connection $db, int $factor, bool $combined, bool $accounts, int $members = 0): void
    {
        $probe = self::createStub(Connection::class);
        $probe->method('getDatabasePlatform')->willReturn($db->getDatabasePlatform());
        $probe->method('convertToPHPValue')->willReturnCallback($db->convertToPHPValue(...));
        $probe->method('beginTransaction')->willReturnCallback($db->beginTransaction(...));
        $probe->method('rollBack')->willReturnCallback($db->rollBack(...));
        $probe->method('executeStatement')->willReturnCallback($db->executeStatement(...));
        $queries = [];

        foreach (['fetchAllAssociative', 'iterateAssociative'] as $method) {
            $probe->method($method)->willReturnCallback(static function (string $sql, array $params, array $types) use ($db, $method, &$queries): iterable {
                $nested = $db->getDatabasePlatform() instanceof PostgreSQLPlatform ? $db->fetchOne("SELECT current_setting('enable_nestloop')") : null;
                $queries[] = [$sql, $params, $types, $nested];

                if ($db->getDatabasePlatform() instanceof SQLitePlatform) {
                    // Before the query runs: SQLite has no time limit, and a bad one would keep the test for minutes.
                    self::assertSqliteReadsOnce($db->fetchAllNumeric('EXPLAIN QUERY PLAN ' . $sql, $params, $types));
                }

                return 'fetchAllAssociative' === $method ? $db->fetchAllAssociative($sql, $params, $types) : $db->iterateAssociative($sql, $params, $types);
            });
        }
        $people = new DbalPeople($probe, new SessionRows($db), self::createStub(ForgetMailRecords::class));
        $times = [];
        $held = array_sum(array_map(static fn (string $table): int => (int) $db->fetchOne('SELECT COUNT(*) FROM ' . $table), self::DIRECTORY));
        $measure = static function (string $what, \Closure $read, bool $page = true) use ($db, $held, &$queries, &$times): array {
            try {
                $queries = [];
                // A savepoint lets EXPLAIN run even after PostgreSQL cancels a statement.
                $db->beginTransaction();

                try {
                    $settings = "SELECT current_setting('enable_nestloop'), current_setting('jit'), current_setting('statement_timeout')";
                    $before = $db->getDatabasePlatform() instanceof PostgreSQLPlatform ? $db->fetchNumeric($settings) : null;
                    $started = hrtime(true);
                    $result = $read();
                    // Printed for a reader, never judged: one runner is ten times slower than another.
                    $times[$what] = (int) round((hrtime(true) - $started) / 1_000_000);

                    if (null !== $before) {
                        self::assertSame($before, $db->fetchNumeric($settings), $what);
                    }
                } finally {
                    $db->rollBack();
                }
            } catch (\Doctrine\DBAL\Exception $error) {
                self::fail("$what: " . $error->getMessage() . self::plans($db, $queries));
            }
            $plan = self::plans($db, $queries, $page);
            self::assertNotSame([], $queries, "$what: no query to judge.");

            if (!$db->getDatabasePlatform() instanceof SQLitePlatform) {
                $most = self::mostRowsRead($db, $queries);
                self::assertGreaterThan(0, $most, "$what: the plan counts no rows.$plan");
                // Twice, because the palette puts names and addresses of two tables together before it compares them.
                self::assertLessThanOrEqual(2 * $held, $most, "$what: one step reads $most rows and the whole directory has $held, so it reads a table again and again.$plan");
            }

            return $result;
        };

        // Inspect the plan and the returned rows independently of the timed reads.
        if ($accounts && $members > 0) {
            $first = $db->fetchOne('SELECT person_id FROM customer_account ORDER BY person_id LIMIT 1');
            $db->executeStatement('UPDATE customer_account SET last_login_at = ? WHERE person_id = ?', ['2031-01-01 12:00:00', $first]);
            $window = AdminListWindow::read(['page' => '1', 'size' => '50'], 50);
            self::assertInstanceOf(AdminListWindow::class, $window);
            $queries = [];
            $sorted = $people->page($window, '', '', '', '', 'lastLogin', 'desc', $combined, $accounts);
            self::assertCount(50, $sorted['items']);
            self::assertInstanceOf(PersonRecord::class, $sorted['items'][0]);
            self::assertSame($first, $sorted['items'][0]->person?->id);
            self::assertNotEmpty(self::plans($db, $queries, true));
        }

        $phones = DirectoryRead::rows($db, static fn (): array => $db->fetchFirstColumn("SELECT d.value FROM customer_contact d JOIN customer c ON c.id = d.customer_id WHERE d.kind = 'phone' AND c.status = 'active' ORDER BY d.id LIMIT 1"));
        $number = substr((string) $phones[0], -8);
        $vatId = substr((string) $db->fetchOne('SELECT vat_id FROM customer WHERE vat_id IS NOT NULL ORDER BY id'), 0, 9);

        foreach ([
            'first page by name'            => ['', 'name', 'asc', 1],
            'last page by name'             => ['', 'name', 'desc', (int) ceil(1920 * $factor / 50)],
            'newest first'                  => ['', 'created', 'desc', 1],
            'by address'                    => ['', PersonInput::ADDRESS, 'asc', 20],
            'search for a family name'      => ['varenkamp', 'name', 'asc', 1],
            'search for a company'          => ['mohnwiese praxis', 'name', 'asc', 1],
            'search for an address'         => ['customer-1999@', 'name', 'asc', 1],
            'search for a VAT id'           => [$vatId, 'name', 'asc', 1],
            'international telephone'       => [(string) $phones[0], 'name', 'asc', 1],
            'search for a telephone number' => [$number, 'name', 'asc', 1],
            ...($combined ? ['legacy mailbox' => ['legacy-volume@', 'name', 'asc', 1]] : []),
        ] as $what => [$search, $sort, $direction, $page]) {
            $window = AdminListWindow::read(['page' => (string) $page, 'size' => '50'], 50);
            self::assertInstanceOf(AdminListWindow::class, $window);
            $answer = $measure($what, static fn (): array => $people->page($window, $search, '', '', '', $sort, $direction, $combined, $accounts));
            self::assertNotSame([], $answer['items'], $what);
            $ids = [];

            foreach ($answer['items'] as $item) {
                if ($item instanceof PersonRecord) {
                    $ids[] = $item->customer->id;
                }
            }
            $lookups = $combined && [] !== $ids ? ('' === $search ? 1 : 2) : 0;
            self::assertCount(1 + $lookups, $queries, $what);

            foreach (array_slice($queries, 1) as [, $params]) {
                self::assertSame($ids, $params['ids'], $what);
            }

            if ('' === $search) {
                self::assertSame(['all' => 1920 * $factor + (int) $combined, 'guest' => 1920 * $factor - $members, 'account' => (int) $combined + $members, 'trash' => 80 * $factor], $answer['counts'], $what);
            }
        }
        $window = AdminListWindow::read(['page' => '1', 'size' => '50'], 50);
        self::assertInstanceOf(AdminListWindow::class, $window);
        $empty = $measure('empty page', static fn (): array => $people->page($window, 'absent@example.invalid', '', '', '', 'name', 'asc', $combined, $accounts));
        self::assertSame([], $empty['items']);
        self::assertCount(1, $queries);

        $palette = $this->palette($probe);
        $queries = [];
        $international = (string) $phones[0];
        self::assertStringStartsWith('+', $international);
        $routes = $palette($international);
        $owner = $db->fetchOne("SELECT customer_id FROM customer_contact WHERE kind = 'phone' AND value = ? ORDER BY id LIMIT 1", [$international]);
        self::assertContains('/customers/' . $owner, $routes);
        self::assertNotEmpty(self::plans($db, $queries));

        foreach (['palette: a family name' => 'varenkamp', 'palette: a company' => 'mohnwiese', 'palette: an address' => 'customer-1999@', 'palette: a telephone number' => $number] as $what => $typed) {
            $routes = $measure($what, static fn (): array => $palette($typed), page: false);
            self::assertNotSame([], $routes, $what);
        }

        if ($combined) {
            $routes = $measure('palette: legacy mailbox', static fn (): array => $palette('legacy-volume@'), page: false);
            self::assertContains('/customers/legacy/' . $db->fetchOne("SELECT id FROM app_user WHERE email = 'legacy-volume@example.invalid'"), $routes);
        }
        fwrite(\STDERR, "\nQA customers, " . (2000 * $factor) . ($combined ? ' combined' : ' records') . ' on ' . $db->getDatabasePlatform()::class . ': ' . implode(', ', array_map(static fn (string $what, int $ms): string => $what . ' ' . $ms . ' ms', array_keys($times), $times)) . "\n");

        self::assertNotEmpty($times, 'No directory timings recorded.');
    }

    /**
     * The palette as staff use it where the customer area is available and the modules are on; only there it has the scope
     * of the customers.
     *
     * @return \Closure(string): list<string> the routes of the answer
     */
    private function palette(Connection $db): \Closure
    {
        $definitions = StarterModules::effective();
        $definitions[ModuleRegistry::CUSTOMER_ACCOUNT] = ['available' => true] + $definitions[ModuleRegistry::CUSTOMER_ACCOUNT];
        $states = self::createStub(ModuleStates::class);
        $states->method('active')->willReturn(true);
        $modules = new ModuleGate($definitions, $states, new NullLogger());
        $tokens = new TokenStorage();
        $tokens->setToken(new UsernamePasswordToken(new InMemoryUser('reader', null), 'staff'));
        $access = self::createStub(AuthorizationCheckerInterface::class);
        $access->method('isGranted')->willReturn(true);
        $budget = new RateLimiterFactory(['id' => 'search', 'policy' => 'sliding_window', 'limit' => 100, 'interval' => '1 minute'], new InMemoryStorage());
        $provider = new PaletteProvider($modules, $access, $tokens, 'v4', $budget, [new PersonPalette($db, $modules)]);

        return static fn (string $typed): array => array_column($provider->provide(new Get(), ['scope' => PersonPalette::SCOPE], ['request' => new Request(['q' => $typed])])->items, 'route');
    }

    /** A registration no set brought: somebody typed the address into the form of the website. The id comes back. */
    private function visitorRegisters(string $address): string
    {
        $c = self::getContainer();
        $now = $c->get(Clock::class)->now();
        $id = Uuid::v7()->toRfc4122();
        $c->get(Registrations::class)->store(new Registration($id, $address, null, null, 'en', RegistrationStatus::Pending, 1, hash('sha256', $id), $now->modify('+48 hours'), $now, $now), null);

        return $id;
    }

    /** @return list<int> */
    private function counts(Connection $db): array
    {
        return array_map(static fn (string $table): int => (int) $db->fetchOne('SELECT COUNT(*) FROM ' . $table), self::TABLES);
    }

    /** @return array<string, int> */
    private function grouped(Connection $db, string $query): array
    {
        $groups = array_map(intval(...), $db->fetchAllKeyValue($query));
        ksort($groups);

        return $groups;
    }
}
