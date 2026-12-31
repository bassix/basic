<?php

declare(strict_types=1);

namespace App\Tests\Unit\Fixtures;

use App\Core\Fixtures\PersonaMailFixtureCommand;
use App\Core\Mail\Application\MailRoutePolicy;
use App\Core\Shared\Application\Transaction;
use App\Core\Shared\Domain\FixtureLoad;
use App\Core\Site\Application\AdministerOperator;
use App\Core\Site\Application\OperatorRules;
use App\Core\Site\Application\SiteRepository;
use App\Core\Site\Domain\Operator;
use App\Core\Site\Infrastructure\Persistence\OperatorSeeder;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Platforms\SQLitePlatform;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\EntityRepository;
use Doctrine\ORM\Query;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Symfony\Component\Console\Input\ArrayInput;
use Symfony\Component\Console\Output\BufferedOutput;

#[Group('critical')]
final class PersonaMailFixtureCommandTest extends TestCase
{
    private const array IDENTITIES = ['admin' => 'owner@example.invalid', 'editorial' => 'writer@example.invalid', 'contact' => 'desk@example.invalid'];

    private EntityManagerInterface $entities;
    private Transaction $transaction;
    private AdministerOperator $operator;

    /** @var array<string,FixtureLoad> */
    private array $receipts = [];

    protected function setUp(): void
    {
        $stored = null;
        $this->entities = self::createStub(EntityManagerInterface::class);
        $this->entities->method('find')->willReturnCallback(function (string $class, int|string $id) use (&$stored): ?object {
            return Operator::class === $class ? $stored : $this->receipts[$id] ?? null;
        });
        $this->entities->method('persist')->willReturnCallback(function (object $entity) use (&$stored): void {
            if ($entity instanceof FixtureLoad) {
                $this->receipts[$entity->id] = $entity;
            } elseif ($entity instanceof Operator) {
                $stored = $entity;
            }
        });
        $this->entities->method('remove')->willReturnCallback(function (FixtureLoad $receipt): void { unset($this->receipts[$receipt->id]); });
        $repository = self::createStub(EntityRepository::class);
        $repository->method('count')->willReturn(0);
        $repository->method('findOneBy')->willReturn(null);
        $this->entities->method('getRepository')->willReturn($repository);
        $connection = self::createStub(Connection::class);
        $connection->method('getDatabasePlatform')->willReturn(new SQLitePlatform());
        $connection->method('getParams')->willReturn(['path' => ':memory:']);
        $this->entities->method('getConnection')->willReturn($connection);
        $query = self::createStub(Query::class);
        $query->method('setParameter')->willReturnSelf();
        $query->method('setMaxResults')->willReturnSelf();
        $query->method('getResult')->willReturnCallback(fn (): array => array_values(array_filter($this->receipts, static fn (FixtureLoad $receipt): bool => 'persona-mail-initialized' !== $receipt->id)));
        $this->entities->method('createQuery')->willReturn($query);
        $this->transaction = self::createStub(Transaction::class);
        $this->transaction->method('runWriting')->willReturnCallback(static fn (callable $work): mixed => $work());
        $site = self::createStub(SiteRepository::class);
        $site->method('operator')->willReturnCallback(static function () use (&$stored): ?Operator { return $stored; });
        $site->method('saveOperator')->willReturnCallback(static function (Operator $operator) use (&$stored): void { $stored = $operator; });
        $rules = OperatorRules::fromFile(__DIR__ . '/../../../config/operator-rules.yaml');
        new OperatorSeeder($this->entities, $rules)->seed();
        $this->operator = new AdministerOperator($site, $rules);
    }

    /** @return iterable<string,array{bool,bool}> */
    public static function restoredProfiles(): iterable
    {
        yield 'old mapping, explicit rerun' => [false, true];

        yield 'old mapping, no rerun' => [false, false];

        yield 'starter, explicit rerun' => [true, true];

        yield 'starter, no rerun' => [true, false];
    }

    #[DataProvider('restoredProfiles')]
    public function testRestoringAnEarlierProfileNeverReclaimsOwnership(bool $starter, bool $rerun): void
    {
        $seed = $this->operator->record();
        self::assertNotNull($seed);
        self::assertSame(0, $this->runFixture());
        $first = $this->operator->record();
        self::assertNotNull($first);
        self::assertSame(0, $this->runFixture('second@example.invalid', true));
        $restored = $this->operator->replace($starter ? $seed : $first);
        $receipts = $this->receipts;

        self::assertSame(1, $this->runFixture('third@example.invalid', $rerun));
        self::assertSame($restored, $this->operator->record());
        self::assertSame($receipts, $this->receipts);
    }

    public function testMultipleLegacyReceiptsCannotEstablishCurrentOwnership(): void
    {
        self::assertSame(0, $this->runFixture());
        $first = $this->operator->record();
        self::assertNotNull($first);
        $legacy = $this->receipts;
        self::assertSame(0, $this->runFixture('second@example.invalid', true));
        $this->receipts += $legacy;
        unset($this->receipts['persona-mail-initialized']);
        $restored = $this->operator->replace($first);
        $receipts = $this->receipts;

        self::assertSame(1, $this->runFixture('third@example.invalid', true));
        self::assertSame($restored, $this->operator->record());
        self::assertSame($receipts, $this->receipts);
    }

    public function testForeignOrReorderedStdinCannotChangeFixedEnvironmentIdentities(): void
    {
        $before = $this->operator->record();

        foreach ([
            [...self::IDENTITIES, 'admin' => 'foreign@example.invalid'],
            [...self::IDENTITIES, 'admin' => self::IDENTITIES['editorial'], 'editorial' => self::IDENTITIES['admin']],
        ] as $identities) {
            self::assertSame(1, $this->runFixture(bounds: implode(',', self::IDENTITIES), stdin: $identities));
            self::assertSame($before, $this->operator->record());
            self::assertSame([], $this->receipts);
        }
    }

    public function testProductionModeRefusesEvenWithValidBounds(): void
    {
        $before = $this->operator->record();
        self::assertSame(1, $this->runFixture(mode: 'prod'));
        self::assertSame($before, $this->operator->record());
        self::assertSame([], $this->receipts);
    }

    /** @param array<string,string>|null $stdin */
    private function runFixture(string $admin = self::IDENTITIES['admin'], bool $rerun = false, ?string $bounds = null, string $mode = 'dev', ?array $stdin = null): int
    {
        $identities = $stdin ?? [...self::IDENTITIES, 'admin' => $admin];
        $fixture = ['MAIL_TEST_SMTP_HOST' => 'mailer', 'MAIL_TEST_SMTP_PORT' => '1025', 'MAIL_TEST_SMTP_ENCRYPTION' => 'none', 'MAIL_TEST_SMTP_USERS' => $bounds ?? implode(',', array_values($identities))];
        $command = new PersonaMailFixtureCommand($this->operator, MailRoutePolicy::fromEnvironment(['DOCKER_MODE' => $mode]), $this->entities, $this->transaction, $fixture);
        $stream = fopen('php://memory', 'r+');
        self::assertIsResource($stream);
        fwrite($stream, json_encode($identities, \JSON_THROW_ON_ERROR));
        rewind($stream);
        $input = new ArrayInput([]);
        $input->setStream($stream);
        $output = new BufferedOutput();

        try {
            $status = $command($input, $output, true, $rerun);
            self::assertStringNotContainsString($admin, $output->fetch());

            return $status;
        } finally {
            fclose($stream);
        }
    }
}
