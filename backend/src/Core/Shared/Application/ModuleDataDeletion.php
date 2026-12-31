<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

use App\Core\Shared\Module\ModuleRegistry;
use Psr\Log\LoggerInterface;
use Symfony\Component\DependencyInjection\Attribute\AutowireIterator;
use Symfony\Component\Messenger\Attribute\AsMessageHandler;
use Symfony\Component\Messenger\MessageBusInterface;

final readonly class ModuleDataDeletion
{
    private const int BATCH = 50;

    /**
     * @param iterable<RetainedModuleData> $sources
     * @param iterable<ModuleDataEraser>   $erasers
     */
    public function __construct(
        #[AutowireIterator('app.retained_module_data')]
        private iterable $sources,
        #[AutowireIterator('app.module_data_eraser')]
        private iterable $erasers,
        private Transaction $transaction,
        private MessageBusInterface $bus,
        private LoggerInterface $securityLogger,
    ) {
    }

    #[AsMessageHandler]
    public function __invoke(EraseModuleBatch $message): void
    {
        $erasers = ModuleRegistry::all()[$message->module]->erasers ?? [];
        $taken = [];

        foreach ($message->targets as [$type, $key]) {
            foreach ($this->erasers as $eraser) {
                if (\in_array($eraser::class, $erasers, true) && $eraser->erase($message->module, $type, $key)) {
                    $taken[$eraser::class][] = $key;

                    continue 2;
                }
            }

            throw new \LogicException('Missing module data eraser.');
        }

        foreach ($this->erasers as $eraser) {
            if ($eraser instanceof ModuleBatchEraser && isset($taken[$eraser::class])) {
                $eraser->finish($message->module, $taken[$eraser::class]);
            }
        }
        $this->securityLogger->info('Module data batch processed.', [
            'actor' => $message->actor, 'module' => $message->module, 'count' => \count($message->targets),
        ]);
    }

    /** @return array<string, int> */
    public function counts(string $module): array
    {
        $counts = [];

        foreach ($this->sourcesFor($module) as $source) {
            $counts += $source->counts();
        }

        return $counts;
    }

    /** Queue the exact selection atomically on the Doctrine transport. Never repeat a live query on retry. */
    public function request(string $module, string $actor, int $expected): bool
    {
        return $this->transaction->runWriting(function () use ($module, $actor, $expected): bool {
            $counts = $this->counts($module);
            $total = array_sum($counts);

            if ($total < 1 || $total !== $expected) {
                throw new Rejected(Rejection::StateConflict);
            }
            $queued = $total > self::BATCH;
            $batch = [];
            $selected = 0;
            $derived = 0;

            foreach ($this->sourcesFor($module) as $source) {
                foreach ($source::DERIVED_COUNTS as $name) {
                    $derived += $counts[$name];
                }

                foreach ($source->targets() as $type => $key) {
                    $batch[] = [$type, $key];
                    ++$selected;

                    if ($queued && self::BATCH === \count($batch)) {
                        $this->bus->dispatch(new EraseModuleBatch($module, $actor, $batch));
                        $batch = [];
                    }
                }
            }

            if ($selected !== $total - $derived) {
                throw new Rejected(Rejection::StateConflict);
            }

            if ([] !== $batch) {
                $message = new EraseModuleBatch($module, $actor, $batch);

                if ($queued) {
                    $this->bus->dispatch($message);
                } else {
                    // Context locks must surround their own write transaction through commit.
                    $this->transaction->afterCommit(fn () => $this($message));
                }
            }
            $this->transaction->afterCommit(fn () => $this->securityLogger->info('Module data deletion requested.', [
                'actor' => $actor, 'module' => $module, 'counts' => $counts, 'queued' => $queued,
            ]));

            return $queued;
        });
    }

    /** @return iterable<RetainedModuleData> */
    private function sourcesFor(string $module): iterable
    {
        $probes = ModuleRegistry::all()[$module]->probes ?? [];

        foreach ($this->sources as $source) {
            if (\in_array($source::class, $probes, true)) {
                yield $source;
            }
        }
    }
}
