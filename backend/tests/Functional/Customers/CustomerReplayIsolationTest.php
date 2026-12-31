<?php

declare(strict_types=1);

namespace App\Tests\Functional\Customers;

use App\Core\CustomerAccount\Application\CustomerAccountSection;
use App\Core\Customers\Application\Person\CustomerRecords;
use App\Core\Customers\Application\Person\CustomerRecordSet;
use App\Core\Customers\Application\Person\ManagePeople;
use App\Core\Customers\Application\Person\PersonId;
use App\Core\Customers\Application\Person\Viewer;
use App\Core\Identity\Application\Area\ErasesOnReplay;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Identity\Application\ReplayAccountErasures;
use App\Core\Mail\Domain\MailSuppression;
use App\Core\Shared\Application\IsolatedTransaction;
use App\Core\Shared\Application\Transaction;
use App\Tests\Support\BadAccountRecords;
use App\Tests\Support\CustomerAccounts;
use App\Tests\Support\CustomerNumberRegister;
use App\Tests\Support\PersonKernel;
use App\Tests\Support\SpyPasswordHasher;
use DAMA\DoctrineTestBundle\PHPUnit\SkipDatabaseRollback;
use Doctrine\DBAL\Connection;
use Doctrine\ORM\EntityManagerInterface;
use Monolog\Handler\TestHandler;
use Monolog\LogRecord;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Console\Application;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Tester\CommandTester;
use Symfony\Component\DependencyInjection\Exception\EnvNotFoundException;
use Symfony\Component\DependencyInjection\ServiceLocator;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Component\Uid\Uuid;

/** The table of bad providers (#2811) in the replay of the person model (#2511), with real commits. */
#[Group('critical')]
final class CustomerReplayIsolationTest extends KernelTestCase
{
    use CustomerAccounts;

    /** @var array<string, string> the customer of each person, by the id of the person, which the ledger names */
    private array $customers = [];

    /** Somebody who is not in the ledger. */
    private string $neighbour = '';

    /** The id of `reset_mail_record` that is taken, by the neighbour. */
    private string $taken = '';

    private string $ledger = '';

    protected function setUp(): void
    {
        self::bootKernel();
        self::getContainer()->set(PasswordHasher::class, new SpyPasswordHasher());
        $this->taken = Uuid::v7()->toRfc4122();
        $this->ledger = self::getContainer()->getParameter('kernel.cache_dir') . '/erasures-' . $this->taken . '.jsonl';
        $neighbour = self::customerWith(Uuid::v7()->toRfc4122() . '@example.invalid');
        $this->neighbour = $neighbour['customer'];
        $this->db()->insert('reset_mail_record', ['id' => $this->taken, 'user_id' => $neighbour['account'], 'entry' => 'account']);

        for ($i = 0; $i < 2; ++$i) {
            $customer = self::customerWith(Uuid::v7()->toRfc4122() . '@example.invalid');
            $this->customers[$customer['person']] = $customer['customer'];
            $this->db()->insert('reset_mail_record', ['id' => Uuid::v7()->toRfc4122(), 'user_id' => $customer['account'], 'entry' => 'account']);
            $this->db()->insert('mail_suppression', ['id' => Uuid::v7()->toRfc4122(), 'address' => BadAccountRecords::sampleRow($customer['person']), 'reason' => 'bounce', 'status_code' => '5.1.1', 'created_at' => '2031-03-04 09:00:00']);
        }
    }

    protected function tearDown(): void
    {
        @unlink($this->ledger);
        $this->db()->executeStatement("DELETE FROM mail_suppression WHERE address LIKE '%@records.invalid'");

        foreach ([...$this->customers, $this->neighbour] as $id) {
            $this->db()->executeStatement('DELETE FROM reset_mail_record WHERE user_id IN (SELECT a.id FROM customer_account a JOIN customer_person p ON p.id = a.person_id WHERE p.customer_id = ?)', [$id]);
            $this->db()->executeStatement('DELETE FROM customer_account WHERE person_id IN (SELECT id FROM customer_person WHERE customer_id = ?)', [$id]);
            $this->db()->update('customer', ['main_person_id' => null], ['id' => $id]);
            $this->db()->delete('customer_person', ['customer_id' => $id]);
            $this->db()->delete('customer', ['id' => $id]);
        }
        CustomerNumberRegister::forgetRetired($this->db());
        parent::tearDown();
    }

    /** @return iterable<string, array{list<string>}> */
    public static function badProviders(): iterable
    {
        // A foreign key to the customer changes nothing: the customer stays anyway until every provider is done.
        foreach (array_diff(BadAccountRecords::WAYS, [BadAccountRecords::HOLDS_THE_ACCOUNT]) as $way) {
            yield $way => [[$way]];
        }

        yield 'two of them, one after the other' => [['opens a transaction in a callback', 'throws']];
    }

    /** @param list<string> $ways */
    #[DataProvider('badProviders')]
    #[SkipDatabaseRollback]
    public function testABadProviderOfACustomerHidesNoOtherAndTheReplayCanBeRepeated(array $ways): void
    {
        $lines = implode('', array_map(static fn (string $id): string => json_encode(['id' => $id, 'at' => '2031-03-05T09:00:00+00:00'], \JSON_THROW_ON_ERROR) . "\n", array_keys($this->customers)));
        touch($this->ledger);
        chmod($this->ledger, 0600);
        file_put_contents($this->ledger, $lines);
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $bad = array_map(fn (string $way): BadAccountRecords => new BadAccountRecords($way, $em, self::getContainer()->get(Transaction::class), $this->taken), $ways);
        $factories = [];

        foreach ($bad as $position => $provider) {
            $factories[BadAccountRecords::class . $position] = $provider->created(...);
        }
        $factories[CustomerAccountSection::class] = static fn (): CustomerRecords => self::getContainer()->get(CustomerAccountSection::class);
        $factories['next'] = fn (): CustomerRecords => $this->next($em);
        self::getContainer()->set(CustomerRecordSet::class, new CustomerRecordSet(new ServiceLocator($factories)));
        self::assertSame(Command::FAILURE, $this->replay());

        // The next providers ran and their data are gone. The customers stay, because the way to their accounts leads through them.
        self::assertSame([0, 1], [$this->rows("mail_suppression WHERE address LIKE '%@records.invalid'"), $this->rows('reset_mail_record')], 'Only the record of the neighbour is left.');
        self::assertSame(2, $this->rows("customer WHERE id IN ('" . implode("', '", $this->customers) . "')"));

        // The failed one is named, and the last word on every customer is a failure.
        $expected = [];

        foreach ($this->customers as $person => $id) {
            array_push($expected, ...array_map(static fn (int $position): array => ['customer_deleted', 'failure', $id, BadAccountRecords::class . $position], array_keys($bad)), ...[['user_deleted', 'failure', $person, ManagePeople::class]]);
        }
        self::assertSame($expected, $this->events());

        // The ids are still in the ledger, and the next replay asks the failed one again.
        self::assertStringEqualsFile($this->ledger, $lines);

        foreach ($bad as $provider) {
            $provider->repaired = true;
        }
        self::assertSame(Command::SUCCESS, $this->replay());
        self::assertSame(array_keys($this->customers), \array_slice($bad[0]->asked, -2));
        self::assertSame([$this->neighbour], $this->db()->fetchFirstColumn('SELECT id FROM customer'));
        self::assertSame(array_map(static fn (string $id): array => ['customer_deleted', 'success', $id, null], array_values($this->customers)), $this->events());
    }

    /**
     * An area takes its own transactions. Whatever it does, the next one finds the same state.
     *
     * @param list<string> $ways
     */
    #[DataProvider('badProviders')]
    #[SkipDatabaseRollback]
    public function testABadAreaLeavesNothingToTheNext(array $ways): void
    {
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $isolated = self::getContainer()->get(IsolatedTransaction::class);
        $transaction = self::getContainer()->get(Transaction::class);
        $next = $this->next($em);

        foreach ($ways as $way) {
            $area = new BadAccountRecords($way, $em, $transaction, $this->taken);
            $id = (string) array_key_first($this->customers);
            self::assertInstanceOf(\Throwable::class, $isolated->contain(static fn () => $transaction->runWriting(static fn () => $area->created()->erase($id))));
        }
        self::assertNull($isolated->contain(fn () => $transaction->runWriting(fn () => $next->erase(new PersonId((string) array_key_first($this->customers))))));
        self::assertSame(1, $this->rows("mail_suppression WHERE address LIKE '%@records.invalid'"));
    }

    /** An area is a service of its own. On a new host it can lack a variable, as a provider can. */
    #[SkipDatabaseRollback]
    public function testAnAreaThatCannotBeCreatedStopsNobody(): void
    {
        $person = (string) array_key_first($this->customers);
        file_put_contents($this->ledger, json_encode(['id' => $person, 'at' => '2031-03-05T09:00:00+00:00'], \JSON_THROW_ON_ERROR) . "\n");
        chmod($this->ledger, 0600);
        $areas = new ServiceLocator([
            'broken'            => static fn (): ErasesOnReplay => throw new EnvNotFoundException('canary'),
            ManagePeople::class => static fn (): ErasesOnReplay => self::getContainer()->get(ManagePeople::class),
        ]);
        $replay = self::getContainer()->get(ReplayAccountErasures::class);
        $replay = \Closure::bind(static fn (): ReplayAccountErasures => clone ($replay, ['areas' => $areas]), null, ReplayAccountErasures::class)();

        try {
            $replay($this->ledger);
            self::fail('A failed erasure must not look like success.');
        } catch (\RuntimeException $failure) {
            self::assertStringContainsString('the security log names the accounts', $failure->getMessage());
        }
        self::assertSame([['customer_deleted', 'success', $this->customers[$person], null], ['user_deleted', 'failure', $person, 'broken']], $this->events());
        self::assertSame(0, $this->rows("customer WHERE id = '" . $this->customers[$person] . "'"));
    }

    /** @param array<mixed> $options */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new PersonKernel('test', true);
    }

    /** Works with the entity manager, as Identity does with its records. */
    private function next(EntityManagerInterface $em): CustomerRecords
    {
        return new readonly class($em) implements CustomerRecords {
            public function __construct(private EntityManagerInterface $em)
            {
            }

            public function export(PersonId $person, Viewer $viewer, ?\DateTimeImmutable $since): array
            {
                return [];
            }

            public function erase(PersonId $person): void
            {
                $row = $this->em->getRepository(MailSuppression::class)->findOneBy(['address' => BadAccountRecords::sampleRow($person->value)]);

                if ($row instanceof MailSuppression) {
                    $this->em->remove($row);
                }
            }
        };
    }

    private function replay(): int
    {
        $tester = new CommandTester(new Application(self::$kernel ?? throw new \LogicException('No kernel.'))->find('app:account:replay-erasures'));

        return $tester->execute(['ledger' => $this->ledger]);
    }

    /** @return list<array{mixed, mixed, mixed, mixed}> event, result, id and failed provider in order; the log is empty afterwards */
    private function events(): array
    {
        $handler = self::getContainer()->get('monolog.handler.main');
        self::assertInstanceOf(TestHandler::class, $handler);
        $records = array_values(array_filter($handler->getRecords(), static fn (LogRecord $record): bool => 'restore' === ($record->context['actorId'] ?? null)));
        self::assertStringNotContainsString('canary', json_encode($records, \JSON_THROW_ON_ERROR), 'The log names no statement and no value.');
        $handler->clear();

        return array_map(static fn (LogRecord $record): array => [$record->context['event'], $record->context['result'], $record->context['customerId'] ?? $record->context['userId'], $record->context['provider'] ?? null], $records);
    }

    private function rows(string $from): int
    {
        return (int) $this->db()->fetchOne('SELECT COUNT(*) FROM ' . $from);
    }

    private function db(): Connection
    {
        return self::getContainer()->get(Connection::class);
    }
}
