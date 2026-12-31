<?php

declare(strict_types=1);

namespace App\Tests\Support;

use Doctrine\DBAL\Cache\QueryCacheProfile;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Driver\AbstractException;
use Doctrine\DBAL\Exception\ConnectionLost;
use Doctrine\DBAL\Exception\DriverException;
use Doctrine\DBAL\Query;
use Doctrine\DBAL\Result;

/** The connection of the application that fails at one step, in the ways a real one does. Without a fault it does its work. */
final class FailingConnection extends Connection
{
    /** The statement does nothing and reports an error; the transaction is still open. */
    public const string FAILS = 'the statement fails';

    /** The same, and the engine has ended the transaction by itself, as SQLite does on a full disk: the rollback fails too. */
    public const string ENDED = 'rollback fails too';

    /** Nothing arrives any more, and the server gives up the open transaction. */
    public const string GONE = 'the connection is gone';

    /** The server does it, and then the connection is gone. */
    public const string UNANSWERED = 'the answer is lost';

    /** @var (\Closure(string): ?string)|null asked before every statement and every step of a transaction; it names the fault */
    private ?\Closure $fault = null;

    /** @var self::GONE|self::ENDED|null */
    private ?string $broken = null;

    public static function of(Connection $db): self
    {
        return new self($db->getParams(), $db->getDriver(), $db->getConfiguration());
    }

    /** @param \Closure(string): ?string $fault */
    public function failAt(\Closure $fault): void
    {
        $this->fault = $fault;
    }

    public function repair(): void
    {
        $this->fault = null;

        if (null !== $this->broken) {
            $this->broken = null;
        }

        while (parent::isTransactionActive()) {
            parent::rollBack();
        }
    }

    #[\Override]
    public function isTransactionActive(): bool
    {
        // The library does not know that the server gave the transaction up.
        return null !== $this->broken || parent::isTransactionActive();
    }

    /**
     * What the server gave up is gone on the driver's side as well. Below lies the transaction of the test, still open: whoever
     * ends a leftover transaction there (#3082) would take back what the test has committed.
     */
    #[\Override]
    public function getNativeConnection()
    {
        return null === $this->broken ? parent::getNativeConnection() : throw $this->error(true);
    }

    #[\Override]
    public function beginTransaction(): void
    {
        $this->step('BEGIN', function (): void {
            parent::beginTransaction();
        });
    }

    #[\Override]
    public function commit(): void
    {
        $this->step('COMMIT', function (): void {
            parent::commit();
        });
    }

    #[\Override]
    public function rollBack(): void
    {
        $this->step('ROLLBACK', function (): void {
            parent::rollBack();
        });
    }

    #[\Override]
    public function executeQuery(string $sql, array $params = [], array $types = [], ?QueryCacheProfile $qcp = null): Result
    {
        return $this->step($sql, fn (): Result => parent::executeQuery($sql, $params, $types, $qcp));
    }

    #[\Override]
    public function executeStatement(string $sql, array $params = [], array $types = []): int|string
    {
        return $this->step($sql, fn (): int|string => parent::executeStatement($sql, $params, $types));
    }

    /**
     * @template T
     *
     * @param \Closure(): T $work
     *
     * @return T
     */
    private function step(string $name, \Closure $work): mixed
    {
        if (self::GONE === $this->broken || (self::ENDED === $this->broken && 'ROLLBACK' === $name)) {
            throw $this->error(self::GONE === $this->broken);
        }

        $kind = $this->fault instanceof \Closure ? ($this->fault)($name) : null;

        if (null === $kind) {
            return $work();
        }

        if (self::UNANSWERED === $kind) {
            $work();
        }

        if (self::FAILS !== $kind) {
            while (parent::isTransactionActive()) {
                parent::rollBack();
            }
            $this->broken = self::ENDED === $kind ? self::ENDED : self::GONE;
        }

        throw $this->error(self::FAILS !== $kind && self::ENDED !== $kind);
    }

    private function error(bool $gone): DriverException
    {
        $error = new class('invented', $gone ? '08006' : 'HY000') extends AbstractException {};

        return $gone ? new ConnectionLost($error, new Query('', [], [])) : new DriverException($error, new Query('', [], []));
    }
}
