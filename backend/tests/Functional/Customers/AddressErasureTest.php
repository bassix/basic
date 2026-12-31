<?php

declare(strict_types=1);

namespace App\Tests\Functional\Customers;

use App\Core\Customers\Infrastructure\Persistence\AddressBooks;
use App\Core\Identity\Application\AccountErasureLedger;
use App\Core\Identity\Application\AccountRecords;
use App\Core\Identity\Application\AccountRecordSet;
use App\Core\Identity\Application\ResetMailRecords;
use App\Core\Mail\Domain\MailSuppression;
use App\Core\Shared\Application\IsolatedTransaction;
use App\Core\Shared\Application\StaffAccessRevoked;
use App\Core\Shared\Application\Transaction;
use App\Tests\Support\AccountErasureRecorder;
use App\Tests\Support\BadAccountRecords;
use App\Tests\Support\CustomerNumberRegister;
use DAMA\DoctrineTestBundle\PHPUnit\SkipDatabaseRollback;
use Doctrine\Bundle\DoctrineBundle\Repository\ServiceEntityRepository;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Platforms\AbstractMySQLPlatform;
use Doctrine\DBAL\Platforms\SQLitePlatform;
use Doctrine\ORM\EntityManagerInterface;
use Monolog\Handler\TestHandler;
use Monolog\LogRecord;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Console\Application;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Tester\CommandTester;
use Symfony\Component\DependencyInjection\ServiceLocator;
use Symfony\Component\EventDispatcher\EventDispatcherInterface;
use Symfony\Component\Uid\Uuid;

/**
 * The replay of the erasure ledger after a restore and the records that belong to an account (#2811): the address book of
 * the starter and the records of a build-out. The tests run the real command and leave the foreign keys as the
 * application has them: MariaDB and PostgreSQL enforce them, SQLite does not.
 */
#[Group('critical')]
final class AddressErasureTest extends KernelTestCase
{
    private const string STREET = 'Canary Road 7';

    protected function tearDown(): void
    {
        CustomerNumberRegister::forgetRetired(self::db());
        parent::tearDown();
    }

    /** @return iterable<string, array{bool}> */
    public static function backups(): iterable
    {
        yield 'the backup brought the account back' => [true];

        yield 'an earlier release replayed and left only the records' => [false];
    }

    #[DataProvider('backups')]
    public function testTheReplayRemovesTheRecordsOfEveryProvider(bool $account): void
    {
        self::bootKernel();
        $erased = $this->customer();
        $kept = $this->customer();
        $own = $this->provider([$erased, $kept]);
        $this->install([$erased], [self::getContainer()->get(AddressBooks::class), $own]);

        if (!$account) {
            self::db()->delete('app_user', ['id' => $erased]);
        }
        $replay = $this->replay();
        self::assertSame(Command::SUCCESS, $replay->getStatusCode());
        self::assertStringContainsString(($account ? 1 : 0) . ' accounts erased again', $replay->getDisplay());
        self::assertSame([0, 0, 0], $this->rows($erased));
        self::assertSame([1, 1, 1], $this->rows($kept), 'Nobody else loses anything.');
        self::assertSame([$kept], $own->kept);
        self::assertSame(Command::SUCCESS, $this->replay()->getStatusCode(), 'A repeated replay finds nothing and harms nothing.');
        self::assertSame([1, 1, 1], $this->rows($kept));
    }

    /** @return iterable<string, array{list<string>}> */
    public static function badProviders(): iterable
    {
        foreach (BadAccountRecords::WAYS as $way) {
            yield $way => [[$way]];
        }

        yield 'two of them, one after the other' => [['opens a transaction in a callback', 'throws']];
    }

    /**
     * Whatever a provider does, the next one, the account and the next id find the same state as the first (#2811). With real
     * commits. The provider after the bad ones works with the entity manager, as the account itself does.
     *
     * @param list<string> $ways
     */
    #[DataProvider('badProviders')]
    #[SkipDatabaseRollback]
    public function testABadProviderHidesNoOtherAndTheReplayCanBeRepeated(array $ways): void
    {
        self::bootKernel();
        $customers = [];
        $staff = Uuid::v7()->toRfc4122();
        $taken = Uuid::v7()->toRfc4122();
        $ledger = self::getContainer()->getParameter('kernel.cache_dir') . '/erasures-' . $staff . '.jsonl';

        try {
            $customers = [$this->customer(), $this->customer()];
            self::db()->insert('app_user', ['id' => $staff, 'email' => $staff . '@example.invalid', 'profiles' => '["ROLE_ADMIN"]', 'status' => 'active', 'locale' => 'en', 'security_version' => 1, 'created_at' => '2031-03-04 09:00:00']);
            self::db()->insert('reset_mail_record', ['id' => $taken, 'user_id' => $staff, 'entry' => 'admin']);

            foreach ($customers as $id) {
                self::db()->insert('mail_suppression', ['id' => Uuid::v7()->toRfc4122(), 'address' => BadAccountRecords::sampleRow($id), 'reason' => 'bounce', 'status_code' => '5.1.1', 'created_at' => '2031-03-04 09:00:00']);
            }
            $lines = implode('', array_map(static fn (string $id): string => json_encode(['id' => $id, 'at' => '2031-03-05T09:00:00+00:00'], \JSON_THROW_ON_ERROR) . "\n", $customers));
            touch($ledger);
            chmod($ledger, 0600);
            file_put_contents($ledger, $lines);

            // Taken once, before anything fails: the services of the replay hold theirs as long.
            $em = self::getContainer()->get(EntityManagerInterface::class);
            $transaction = self::getContainer()->get(Transaction::class);
            $bad = array_map(static fn (string $way): BadAccountRecords => new BadAccountRecords($way, $em, $transaction, $taken), $ways);
            $next = $this->provider($customers, static function (string $user) use ($em): void {
                $row = $em->getRepository(MailSuppression::class)->findOneBy(['address' => BadAccountRecords::sampleRow($user)]);

                if ($row instanceof MailSuppression) {
                    $em->remove($row);
                }
            });
            $this->providers([...$bad, self::getContainer()->get(AddressBooks::class), $next]);
            // Where the engine enforces it, a foreign key of the failed provider keeps the account until the next replay.
            $held = \in_array(BadAccountRecords::HOLDS_THE_ACCOUNT, $ways, true) && $this->rowsOfTheirOwn($customers) ? 1 : 0;
            $replay = $this->replay($ledger);
            self::assertSame(Command::FAILURE, $replay->getStatusCode());
            self::assertStringContainsString('keep traffic and workers stopped', $replay->getDisplay());

            // The next provider ran, and its data are gone, as are the address book and the account.
            self::assertSame($customers, $next->asked);
            self::assertSame(0, (int) self::db()->fetchOne("SELECT COUNT(*) FROM mail_suppression WHERE address LIKE '%@records.invalid'"));
            self::assertSame([[$held, 0, 0], [$held, 0, 0]], array_map($this->rows(...), $customers));

            // The failed one is named, and no account whose records are left ends with a success.
            $expected = [];

            foreach ($customers as $id) {
                array_push($expected, ...array_map(static fn (int $position): array => [$id, 'failure', BadAccountRecords::class . $position], array_keys($bad)), ...[[$id, 'failure', null]]);
            }
            self::assertSame($expected, $this->events());

            // The ids are still in the ledger, and the next replay asks the failed one again.
            self::assertStringEqualsFile($ledger, $lines);

            foreach ($bad as $provider) {
                $provider->repaired = true;
            }
            self::assertSame(Command::SUCCESS, $this->replay($ledger)->getStatusCode());
            self::assertSame($customers, \array_slice($bad[0]->asked, -2));
            self::assertSame(array_map(static fn (string $id): array => [$id, 1 === $held ? 'success' : 'not_found', null], $customers), $this->events());
            self::assertSame([[0, 0, 0], [0, 0, 0]], array_map($this->rows(...), $customers));
            self::assertSame([$staff], self::db()->fetchFirstColumn('SELECT user_id FROM reset_mail_record WHERE id = ?', [$taken]));
        } finally {
            @unlink($ledger);
            self::db()->executeStatement('DROP TABLE IF EXISTS ' . BadAccountRecords::TABLE);

            foreach ([...$customers, $staff] as $id) {
                foreach (['legacy_customer_address' => 'user_id', 'legacy_customer' => 'user_id', 'reset_mail_record' => 'user_id', 'app_user' => 'id'] as $table => $key) {
                    self::db()->delete($table, [$key => $id]);
                }
                self::db()->delete('mail_suppression', ['address' => BadAccountRecords::sampleRow($id)]);
            }
        }
    }

    /** The deletion of an account can fail by itself, for example because a stored mail cannot be removed. */
    #[SkipDatabaseRollback]
    public function testAFailureOfTheAccountItselfStopsNobodyElse(): void
    {
        self::bootKernel();
        $customers = [$this->customer(), $this->customer()];

        try {
            $this->install($customers, [self::getContainer()->get(AddressBooks::class)]);
            $events = self::getContainer()->get(EventDispatcherInterface::class);
            $failing = static function (StaffAccessRevoked $event) use ($customers): void {
                if ($customers[0] === $event->userId) {
                    throw new \Exception('canary@example.invalid');
                }
            };
            $events->addListener(StaffAccessRevoked::class, $failing);
            self::assertSame(Command::FAILURE, $this->replay()->getStatusCode());
            self::assertSame([[1, 0, 0], [0, 0, 0]], array_map($this->rows(...), $customers));
            self::assertSame([[$customers[0], 'failure', null], [$customers[1], 'success', null]], $this->events());
            $events->removeListener(StaffAccessRevoked::class, $failing);
            self::assertSame(Command::SUCCESS, $this->replay()->getStatusCode());
            self::assertSame([0, 0, 0], $this->rows($customers[0]));
        } finally {
            foreach ($customers as $id) {
                foreach (['legacy_customer_address' => 'user_id', 'legacy_customer' => 'user_id', 'app_user' => 'id'] as $table => $key) {
                    self::db()->delete($table, [$key => $id]);
                }
            }
        }
    }

    /** Before the ids come the notices of accounts that are gone. They hold nobody up either. */
    public function testAFailureAmongTheNoticesStopsNobody(): void
    {
        self::bootKernel();
        $customer = $this->customer();
        $notices = self::createStub(ResetMailRecords::class);
        $notices->method('orphanedRecordIds')->willThrowException(new \Exception('canary'));
        self::getContainer()->set(ResetMailRecords::class, $notices);
        $this->install([$customer], [self::getContainer()->get(AddressBooks::class)]);
        self::assertSame(Command::FAILURE, $this->replay()->getStatusCode());
        self::assertSame([0, 0, 0], $this->rows($customer));
        self::assertSame([[null, 'failure', null], [$customer, 'success', null]], $this->events());
    }

    /** @return iterable<string, array{\Closure(EntityManagerInterface): (\Closure(string): mixed)}> what the provider keeps, and its erase() */
    public static function keepers(): iterable
    {
        yield 'a repository' => [static function (EntityManagerInterface $em): \Closure {
            $repository = new ServiceEntityRepository(self::getContainer()->get('doctrine'), MailSuppression::class);

            return static function (string $address) use ($em, $repository): void {
                foreach ($repository->findBy(['address' => $address]) as $row) {
                    $em->remove($row);
                }
            };
        }];

        yield 'a query' => [static function (EntityManagerInterface $em): \Closure {
            $query = $em->createQuery('DELETE FROM ' . MailSuppression::class . ' s WHERE s.address = :address');

            return static fn (string $address): mixed => $query->setParameter('address', $address)->execute();
        }];

        yield 'a prepared statement' => [static function (EntityManagerInterface $em): \Closure {
            $delete = $em->getConnection()->prepare('DELETE FROM mail_suppression WHERE address = ?');

            return static function (string $address) use ($delete): void {
                $delete->bindValue(1, $address);
                $delete->executeStatement();
            };
        }];

        yield 'a setting of the connection' => [static function (EntityManagerInterface $em): \Closure {
            $db = $em->getConnection();
            [$set, $get] = match (true) {
                $db->getDatabasePlatform() instanceof SQLitePlatform        => ['PRAGMA cache_size = 4711', 'PRAGMA cache_size'],
                $db->getDatabasePlatform() instanceof AbstractMySQLPlatform => ['SET @kept = 4711', 'SELECT @kept'],
                default                                                     => ["SET application_name = '4711'", 'SHOW application_name'],
            };
            $db->executeStatement($set);

            return static function (string $address) use ($db, $get): void {
                self::assertSame('4711', (string) $db->fetchOne($get));
                $db->delete('mail_suppression', ['address' => $address]);
            };
        }];
    }

    /**
     * A provider that does its work may keep everything but an entity from one id to the next.
     *
     * @param \Closure(EntityManagerInterface): (\Closure(string): mixed) $keeper
     */
    #[DataProvider('keepers')]
    #[SkipDatabaseRollback]
    public function testAGoodProviderErasesEveryIdWithWhatItKeeps(\Closure $keeper): void
    {
        self::bootKernel();
        $ids = [Uuid::v7()->toRfc4122(), Uuid::v7()->toRfc4122()];

        try {
            foreach ($ids as $id) {
                self::db()->insert('mail_suppression', ['id' => Uuid::v7()->toRfc4122(), 'address' => BadAccountRecords::sampleRow($id), 'reason' => 'bounce', 'status_code' => '5.1.1', 'created_at' => '2031-03-04 09:00:00']);
            }
            $erase = $keeper(self::getContainer()->get(EntityManagerInterface::class));
            $this->install($ids, [$this->provider($ids, static fn (string $user): mixed => $erase(BadAccountRecords::sampleRow($user))), self::getContainer()->get(AddressBooks::class)]);
            self::assertSame(Command::SUCCESS, $this->replay()->getStatusCode());
            self::assertSame(0, (int) self::db()->fetchOne("SELECT COUNT(*) FROM mail_suppression WHERE address LIKE '%@records.invalid'"));
        } finally {
            self::db()->executeStatement("DELETE FROM mail_suppression WHERE address LIKE '%@records.invalid'");
        }
    }

    /**
     * PostgreSQL gives up a transaction in which a statement has failed and makes a rollback of its commit without a word. The
     * other two go on. In every case: who reports success has erased.
     */
    #[SkipDatabaseRollback]
    public function testASwallowedErrorIsNoSuccessWhenItTookTheErasureBack(): void
    {
        self::bootKernel();
        $address = Uuid::v7()->toRfc4122() . '@records.invalid';
        self::db()->insert('mail_suppression', ['id' => Uuid::v7()->toRfc4122(), 'address' => $address, 'reason' => 'bounce', 'status_code' => '5.1.1', 'created_at' => '2031-03-04 09:00:00']);

        try {
            $failure = self::getContainer()->get(IsolatedTransaction::class)->attempt(static function () use ($address): void {
                self::db()->delete('mail_suppression', ['address' => $address]);

                try {
                    self::db()->executeStatement('SELECT canary FROM a_table_that_is_missing');
                } catch (\Throwable) {
                    // As a provider does that believes it can go on.
                }
            });
            self::assertSame($failure instanceof \Throwable ? 1 : 0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM mail_suppression WHERE address = ?', [$address]));
        } finally {
            self::db()->delete('mail_suppression', ['address' => $address]);
        }
    }

    /** @return list<array{mixed, mixed, mixed}> id, result and failed provider of every erasure in the security log, in order; the log is empty afterwards */
    private function events(): array
    {
        $handler = self::getContainer()->get('monolog.handler.main');
        self::assertInstanceOf(TestHandler::class, $handler);
        $records = array_values(array_filter($handler->getRecords(), static fn (LogRecord $record): bool => 'user_deleted' === ($record->context['event'] ?? null)));
        self::assertStringNotContainsString('canary', json_encode($records, \JSON_THROW_ON_ERROR), 'The log names no statement and no value.');
        $handler->clear();

        return array_map(static fn (LogRecord $record): array => [$record->context['userId'], $record->context['result'], $record->context['provider'] ?? null], $records);
    }

    /**
     * @param list<string>         $ids
     * @param list<AccountRecords> $providers
     */
    private function install(array $ids, array $providers): void
    {
        $ledger = new AccountErasureRecorder();
        $ledger->ids = $ids;
        self::getContainer()->set(AccountErasureLedger::class, $ledger);
        $this->providers($providers);
    }

    /** @param list<AccountRecords> $providers */
    private function providers(array $providers): void
    {
        $factories = [];

        foreach ($providers as $position => $provider) {
            $factories[$provider::class . $position] = $provider instanceof BadAccountRecords ? $provider->created(...) : static fn (): AccountRecords => $provider;
        }
        self::getContainer()->set(AccountRecordSet::class, new AccountRecordSet(new ServiceLocator($factories)));
    }

    /**
     * A table of a project with a foreign key to the account and without a cascade.
     *
     * @param list<string> $customers
     *
     * @return bool whether the engine enforces it
     */
    private function rowsOfTheirOwn(array $customers): bool
    {
        $platform = self::db()->getDatabasePlatform();
        $like = $platform instanceof AbstractMySQLPlatform ? ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci' : '';
        self::db()->executeStatement('CREATE TABLE ' . BadAccountRecords::TABLE . ' (user_id VARCHAR(36) NOT NULL PRIMARY KEY, CONSTRAINT fk_bad_account_records FOREIGN KEY (user_id) REFERENCES app_user (id))' . $like);

        foreach ($customers as $id) {
            self::db()->insert(BadAccountRecords::TABLE, ['user_id' => $id]);
        }

        return !$platform instanceof SQLitePlatform;
    }

    /**
     * Records of a build-out under the id of an account.
     *
     * @param list<string> $ids
     *
     * @return AccountRecords&object{kept: list<string>, asked: list<string>}
     */
    private function provider(array $ids, ?\Closure $before = null): AccountRecords
    {
        return new class($ids, $before) implements AccountRecords {
            /** @var list<string> */
            public array $asked = [];

            /** @param list<string> $kept */
            public function __construct(public array $kept, private readonly ?\Closure $before)
            {
            }

            public function export(string $user): array
            {
                return [];
            }

            public function erase(string $user): void
            {
                $this->asked[] = $user;

                if ($this->before instanceof \Closure) {
                    ($this->before)($user);
                }
                $this->kept = array_values(array_diff($this->kept, [$user]));
            }
        };
    }

    private function customer(): string
    {
        $user = Uuid::v7()->toRfc4122();
        $address = Uuid::v7()->toRfc4122();
        $created = '2031-03-04 09:00:00';
        self::db()->insert('app_user', [
            'id'     => $user, 'email' => $user . '@example.invalid', 'profiles' => '["ROLE_CUSTOMER"]',
            'status' => 'active', 'locale' => 'en', 'security_version' => 1, 'created_at' => $created,
        ]);
        self::db()->insert('legacy_customer', ['user_id' => $user, 'revision' => Uuid::v7()->toRfc4122()]);
        self::db()->insert('legacy_customer_address', ['id' => $address, 'user_id' => $user, 'created_at' => $created, 'postal' => json_encode(['street' => self::STREET], \JSON_THROW_ON_ERROR)]);
        self::db()->update('legacy_customer', ['default_id' => $address], ['user_id' => $user]);

        return $user;
    }

    /** @return list<int> the rows of the account, the address book and the addresses */
    private function rows(string $user): array
    {
        return array_map(static fn (string $from): int => (int) self::db()->fetchOne('SELECT COUNT(*) FROM ' . $from . ' = ?', [$user]), ['app_user WHERE id', 'legacy_customer WHERE user_id', 'legacy_customer_address WHERE user_id']);
    }

    private function replay(string $ledger = 'private-ledger'): CommandTester
    {
        $tester = new CommandTester(new Application(self::$kernel ?? throw new \LogicException('No kernel.'))->find('app:account:replay-erasures'));
        $tester->execute(['ledger' => $ledger]);

        return $tester;
    }

    private static function db(): Connection
    {
        return self::getContainer()->get(Connection::class);
    }
}
