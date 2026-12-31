<?php

declare(strict_types=1);

namespace App\Tests\Support;

use Psr\Log\AbstractLogger;

/** Fail one actual database write, before execution, without introducing a production failure switch. */
final class SetLoadFailure extends AbstractLogger
{
    /** @var \Closure(string, array<array-key, mixed>): bool|null */
    private ?\Closure $matches = null;

    /** @param \Closure(string, array<array-key, mixed>): bool $matches */
    public function arm(\Closure $matches): void
    {
        $this->matches = $matches;
    }

    public function disarm(): void
    {
        $this->matches = null;
    }

    public function log($level, string|\Stringable $message, array $context = []): void
    {
        $sql = $context['sql'] ?? null;
        $params = $context['params'] ?? [];

        if ($this->matches instanceof \Closure && \is_string($sql) && \is_array($params) && ($this->matches)($sql, $params)) {
            $this->disarm();

            throw new \LogicException('Injected set-stage write failure.');
        }
    }
}
