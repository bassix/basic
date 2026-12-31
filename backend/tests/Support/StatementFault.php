<?php

declare(strict_types=1);

namespace App\Tests\Support;

use Psr\Log\AbstractLogger;

/**
 * Work of a test right before one statement of the application, for example a failure as of a full disk. It is the logger
 * of a DBAL logging middleware, which names every statement and the commit before they run.
 */
final class StatementFault extends AbstractLogger
{
    /** @var list<string> */
    private array $steps = [];

    private ?\Closure $then = null;

    /**
     * Waits for each pattern in turn and does the work of the test at the last one, once: it throws, or it does what
     * another process does right then.
     *
     * @param non-empty-list<string> $patterns regular expressions for SQL, or for `COMMIT`
     */
    public function reach(array $patterns, \Closure $then): void
    {
        $this->steps = $patterns;
        $this->then = $then;
    }

    /** Whether every pattern was met; a pattern that no statement matches would prove nothing. */
    public function met(): bool
    {
        return [] === $this->steps;
    }

    /** @param array<mixed> $context */
    public function log($level, string|\Stringable $message, array $context = []): void
    {
        $sql = $context['sql'] ?? null;
        $name = \is_string($sql) ? $sql : ('Committing transaction' === (string) $message ? 'COMMIT' : '');

        if ([] === $this->steps || 1 !== preg_match($this->steps[0], $name)) {
            return;
        }
        array_shift($this->steps);

        if ([] === $this->steps && $this->then instanceof \Closure) {
            $then = $this->then;
            $this->then = null;
            $then();
        }
    }
}
