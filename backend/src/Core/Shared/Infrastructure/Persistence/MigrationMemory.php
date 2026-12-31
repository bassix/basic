<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure\Persistence;

use Doctrine\Bundle\DoctrineBundle\Attribute\AsDoctrineListener;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\Event\MigrationsVersionEventArgs;
use Doctrine\Migrations\Events;
use Doctrine\Migrations\Version\ExecutionResult;
use Symfony\Bridge\Doctrine\Middleware\Debug\DebugDataHolder;
use Symfony\Component\DependencyInjection\Attribute\Autowire;

/**
 * Migrations 3.9 retains each result's full schema, although real runs introspect the database again for every version.
 * Release those snapshots and the profiler's query/backtrace history at version boundaries, rather than retaining the chain.
 * Dry runs still need their schemas to calculate the next version (stack conventions, Migrations).
 */
#[AsDoctrineListener(event: Events::onMigrationsVersionExecuting)]
#[AsDoctrineListener(event: Events::onMigrationsVersionExecuted)]
#[AsDoctrineListener(event: Events::onMigrationsVersionSkipped)]
final readonly class MigrationMemory
{
    public function __construct(#[Autowire(service: 'doctrine.debug_data_holder')] private DebugDataHolder $queries)
    {
    }

    public function onMigrationsVersionExecuting(MigrationsVersionEventArgs $event): void
    {
        $migration = $event->getPlan()->getMigration();

        if ($migration instanceof StreamingMigration) {
            $migration->prepareExecution($event->getMigratorConfiguration()->isDryRun(), $this->queries->reset(...));
        }
    }

    public function onMigrationsVersionExecuted(MigrationsVersionEventArgs $event): void
    {
        $result = $event->getPlan()->getResult();

        if (!$event->getMigratorConfiguration()->isDryRun() && $result instanceof ExecutionResult) {
            // SQL, execution time, status and metadata remain; only the unused schema snapshot is replaced.
            $result->setToSchema(Schema::editor()->create());
        }

        $this->queries->reset();
    }

    public function onMigrationsVersionSkipped(): void
    {
        $this->queries->reset();
    }
}
