<?php

declare(strict_types=1);

namespace App\Core\Fixtures;

use Symfony\Bridge\Doctrine\Middleware\Debug\DebugDataHolder;
use Symfony\Bridge\Doctrine\Middleware\Debug\Query;
use Symfony\Component\DependencyInjection\Attribute\AsDecorator;
use Symfony\Component\DependencyInjection\Attribute\AutowireDecorated;

/** A bulk import must not retain every SQL parameter and backtrace in the debug profiler. */
#[AsDecorator(decorates: 'doctrine.debug_data_holder')]
final class FixtureQueryLog extends DebugDataHolder
{
    private bool $collect = true;

    public function __construct(#[AutowireDecorated] private readonly DebugDataHolder $inner)
    {
    }

    /**
     * @template T
     *
     * @param callable(): T $work
     *
     * @return T
     */
    public function withoutQueries(callable $work): mixed
    {
        $previous = $this->collect;
        $this->collect = false;

        try {
            return $work();
        } finally {
            $this->collect = $previous;
        }
    }

    #[\Override]
    public function addQuery(string $connectionName, Query $query): void
    {
        if ($this->collect) {
            $this->inner->addQuery($connectionName, $query);
        }
    }

    /** @return array<string, list<array<string, mixed>>> */
    #[\Override]
    public function getData(): array
    {
        return $this->inner->getData();
    }

    #[\Override]
    public function reset(): void
    {
        $this->inner->reset();
    }
}
