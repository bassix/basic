<?php

declare(strict_types=1);

namespace App\Tests\Support;

use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Platforms\AbstractMySQLPlatform;
use Doctrine\DBAL\Platforms\PostgreSQLPlatform;
use Doctrine\DBAL\Platforms\SQLitePlatform;
use Psr\Log\AbstractLogger;

final class ContentQueryCounter extends AbstractLogger
{
    public int $queries = 0;
    private bool $captureStatements = false;
    private bool $countStatements = false;

    /** @var array<string,int> */
    private array $counts = [];

    /** @var list<array{sql:string,params:array<array-key,mixed>,types:array<array-key,mixed>}> */
    private array $statements = [];

    public function beginCapture(): void
    {
        $this->statements = [];
        $this->captureStatements = true;
    }

    /** @return list<array{sql:string,params:array<array-key,mixed>,types:array<array-key,mixed>}> */
    public function endCapture(): array
    {
        $this->captureStatements = false;

        $statements = $this->statements;
        $this->statements = [];

        return $statements;
    }

    /** Only for internally captured publication reads on a generated fixture. */
    public static function planSql(Connection $db, string $sql): string
    {
        if (1 !== preg_match('/^\s*(SELECT|WITH)\b/i', $sql)) {
            throw new \RuntimeException('Only captured reads may be analysed.');
        }

        return match (true) {
            $db->getDatabasePlatform() instanceof SQLitePlatform        => 'EXPLAIN QUERY PLAN ',
            $db->getDatabasePlatform() instanceof AbstractMySQLPlatform => 'ANALYZE FORMAT=JSON ',
            $db->getDatabasePlatform() instanceof PostgreSQLPlatform    => 'EXPLAIN (ANALYZE, BUFFERS) ',
            default                                                     => throw new \RuntimeException('Unsupported publication database.'),
        } . $sql;
    }

    public function beginQueryCounts(): void
    {
        $this->counts = [];
        $this->countStatements = true;
    }

    /** @return array<string,int> */
    public function endQueryCounts(): array
    {
        $this->countStatements = false;
        $counts = $this->counts;
        $this->counts = [];

        return $counts;
    }

    public function log($level, string|\Stringable $message, array $context = []): void
    {
        if (isset($context['sql'])) {
            ++$this->queries;

            if ($this->countStatements && is_string($context['sql'])) {
                $sql = $context['sql'];
                $this->counts[$sql] = ($this->counts[$sql] ?? 0) + 1;
            }

            if ($this->captureStatements && is_string($context['sql'])) {
                $this->statements[] = ['sql' => $context['sql'], 'params' => is_array($context['params'] ?? null) ? $context['params'] : [], 'types' => is_array($context['types'] ?? null) ? $context['types'] : []];
            }
        }
    }
}
