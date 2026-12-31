<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Core\Customers\Application\Person\CustomerRecords;
use App\Core\Customers\Application\Person\PersonId;
use App\Core\Customers\Application\Person\Viewer;
use App\Core\Identity\Application\AccountRecords;
use App\Core\Identity\Domain\ResetMailRecord;
use App\Core\Mail\Domain\MailSuppression;
use App\Core\Shared\Application\Transaction;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\DependencyInjection\Exception\EnvNotFoundException;

/** The records of a build-out whose erasure goes wrong in one of many ways (#2811), of an account or of a customer. */
final class BadAccountRecords implements AccountRecords, CustomerRecords
{
    /** As on a new host whose environment lacks a variable of the project. */
    public const string NOT_CREATED = 'cannot be created';

    /** Its row in TABLE has a foreign key to the account, without a cascade. MariaDB and PostgreSQL keep the account then. */
    public const string HOLDS_THE_ACCOUNT = 'throws and keeps a row that holds the account';

    public const string TABLE = 'bad_account_records';

    /** Whoever finds another way adds a row here and no branch in the application. */
    public const array WAYS = [
        self::NOT_CREATED,
        self::HOLDS_THE_ACCOUNT,
        'throws',
        'lets a statement fail',
        'schedules a write that cannot succeed',
        'swallows a flush that fails',
        'leaves a transaction open',
        'leaves a transaction open and throws',
        'commits once too often',
        'rolls back once too often',
        'allows only a rollback',
        'closes the entity manager',
        'closes the connection',
        'throws in a callback',
        'schedules a write in a callback',
        'schedules a write in a callback and throws',
        'changes an entity in a callback',
        'opens a transaction in a callback',
        'opens a transaction in a callback with SQL',
        'keeps the connection and a transaction with a lock',
        'commits in a callback',
        'closes the entity manager in a callback',
        'switches auto-commit off',
        'switches auto-commit off in a callback',
        'leaves a transaction that allows only a rollback in a callback',
        'closes the connection in a callback',
        'closes the connection over a transaction that allows only a rollback in a callback',
        'closes the connection, but keeps it with a transaction and a lock',
    ];

    public bool $repaired = false;

    /** Whatever holds the connection keeps it open. */
    public mixed $kept = null;

    /** @var list<string> */
    public array $asked = [];

    /** @param string $taken an id of `reset_mail_record` that is there already */
    public function __construct(private readonly string $way, private readonly EntityManagerInterface $em, private readonly Transaction $transaction, private readonly string $taken)
    {
    }

    /** The address of a sample block that belongs to an id. It has the form of an entry without a name, so the daily task leaves it to the providers. */
    public static function sampleRow(string $user): string
    {
        return 'lifted:' . $user . '@records.invalid';
    }

    /** The factory of the service locator. */
    public function created(): self
    {
        return $this->repaired || self::NOT_CREATED !== $this->way ? $this : throw new EnvNotFoundException('canary');
    }

    public function export(string|PersonId $user, ?Viewer $viewer = null, ?\DateTimeImmutable $since = null): array
    {
        return [];
    }

    public function erase(string|PersonId $user): void
    {
        // One class for both ports: an account of today and a person of a customer.
        $user = $user instanceof PersonId ? $user->value : $user;
        $this->asked[] = $user;

        $db = $this->em->getConnection();

        if ($this->repaired) {
            if (self::HOLDS_THE_ACCOUNT === $this->way) {
                $db->delete(self::TABLE, ['user_id' => $user]);
            }

            return;
        }
        match ($this->way) {
            self::HOLDS_THE_ACCOUNT                              => $this->fail(),
            'throws'                                             => $this->fail(),
            'lets a statement fail'                              => $db->executeStatement('SELECT canary FROM a_table_that_is_missing'),
            'schedules a write that cannot succeed'              => $this->invalidWrite($user),
            'swallows a flush that fails'                        => $this->swallowedFlush($user),
            'leaves a transaction open'                          => $db->beginTransaction(),
            'leaves a transaction open and throws'               => $this->fail($db->beginTransaction(...)),
            'commits once too often'                             => $db->commit(),
            'rolls back once too often'                          => $db->rollBack(),
            'allows only a rollback'                             => $db->setRollbackOnly(),
            'closes the entity manager'                          => $this->em->close(),
            'closes the connection'                              => $db->close(),
            'throws in a callback'                               => $this->transaction->afterCommit(fn (): never => $this->fail()),
            'schedules a write in a callback'                    => $this->transaction->afterCommit(fn () => $this->invalidWrite($user)),
            'schedules a write in a callback and throws'         => $this->transaction->afterCommit(fn (): never => $this->fail(fn () => $this->invalidWrite($user))),
            'changes an entity in a callback'                    => $this->transaction->afterCommit(fn () => $this->em->getRepository(MailSuppression::class)->findOneBy(['address' => self::sampleRow($user)])?->lift(new \DateTimeImmutable(), 'canary')),
            'opens a transaction in a callback'                  => $this->transaction->afterCommit($db->beginTransaction(...)),
            'opens a transaction in a callback with SQL'         => $this->transaction->afterCommit(static fn (): int|string => $db->executeStatement('BEGIN')),
            'keeps the connection and a transaction with a lock' => $this->transaction->afterCommit(function () use ($db, $user): void {
                $this->kept = $db->getNativeConnection();
                $db->executeStatement('BEGIN');
                $db->executeStatement('DELETE FROM mail_suppression WHERE address = ?', [self::sampleRow($user)]);
            }),
            'commits in a callback'                                          => $this->transaction->afterCommit($db->commit(...)),
            'closes the entity manager in a callback'                        => $this->transaction->afterCommit($this->em->close(...)),
            'switches auto-commit off'                                       => $db->setAutoCommit(false),
            'switches auto-commit off in a callback'                         => $this->transaction->afterCommit(static fn () => $db->setAutoCommit(false)),
            'leaves a transaction that allows only a rollback in a callback' => $this->transaction->afterCommit(static function () use ($db): void {
                $db->beginTransaction();
                $db->setRollbackOnly();
            }),
            'closes the connection in a callback'                                                => $this->transaction->afterCommit($db->close(...)),
            'closes the connection over a transaction that allows only a rollback in a callback' => $this->transaction->afterCommit(static function () use ($db): void {
                $db->beginTransaction();
                $db->setRollbackOnly();
                $db->close();
            }),
            'closes the connection, but keeps it with a transaction and a lock' => $this->transaction->afterCommit(function () use ($db, $user): void {
                $this->kept = $db->getNativeConnection();
                $db->executeStatement('BEGIN');
                $db->executeStatement('DELETE FROM mail_suppression WHERE address = ?', [self::sampleRow($user)]);
                $db->close();
            }),
            default => throw new \LogicException('Unknown way: ' . $this->way),
        };
    }

    private function fail(?\Closure $before = null): never
    {
        if ($before instanceof \Closure) {
            $before();
        }

        throw new \RuntimeException('canary');
    }

    private function invalidWrite(string $user): void
    {
        $this->em->persist(new ResetMailRecord($this->taken, $user));
    }

    private function swallowedFlush(string $user): void
    {
        $this->invalidWrite($user);

        try {
            $this->em->flush();
        } catch (\Throwable) {
            // As a provider does that believes it can go on.
        }
    }
}
