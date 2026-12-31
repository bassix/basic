<?php

declare(strict_types=1);

namespace App\Core\Fixtures;

use App\Core\Mail\Domain\MailDeliveryReport;
use App\Core\Mail\Domain\MailEvent;
use App\Core\Mail\Domain\MailIntent;
use Doctrine\ORM\EntityManagerInterface;

/** Durable historical-record ownership, pruned after the content target succeeds.
 * @phpstan-import-type Record from DemoActivity */
final readonly class DemoActivityRecords
{
    /** Stable receipt kinds; parents precede dependants so pruning can traverse the list backwards. */
    private const array TYPES = [
        10 => MailIntent::class,
        MailEvent::class,
        MailDeliveryReport::class,
    ];

    private V4SetRecords $ownership;

    public function __construct(private EntityManagerInterface $entities)
    {
        $this->ownership = new V4SetRecords($entities->getConnection(), 'ac');
    }

    /** @param list<Record> $records */
    public function stage(DemoSet $set, array $records, SetHistory $history): void
    {
        $this->ownership->stage($set, $this->target($set, $records, $history));
    }

    /**
     * What earlier loads of the set left of one receipt kind, also what a later revision of its files no longer names: a
     * section asks before it writes, so that it knows its own rows from those of somebody else.
     *
     * @return list<string>
     */
    public function owned(DemoSet $set, int $kind): array
    {
        $prefix = $this->ownership->kind($set, (string) $kind);

        return array_values(array_filter($this->ownership->read($set), static fn (string $key): bool => str_starts_with($key, $prefix), \ARRAY_FILTER_USE_KEY));
    }

    /** @param list<Record> $records
     * @param \Closure(array<int, list<string>>): void $prune */
    public function prune(DemoSet $set, array $records, SetHistory $history, \Closure $prune): void
    {
        $target = $this->target($set, $records, $history);
        $obsolete = array_diff($this->ownership->read($set), $target);

        if ([] === $obsolete) {
            return;
        }
        $this->entities->getConnection()->transactional(function () use ($set, $target, $obsolete, $prune): void {
            $parts = [];

            foreach ($obsolete as $key => $id) {
                $kind = (int) $this->ownership->receiptKind($set, $key);

                if (!isset(self::TYPES[$kind])) {
                    $parts[$kind][] = $id;
                }
            }

            foreach (array_reverse(self::TYPES, true) as $kind => $class) {
                $prefix = $this->ownership->kind($set, (string) $kind);

                foreach ($obsolete as $key => $id) {
                    if (!str_starts_with($key, $prefix)) {
                        continue;
                    }
                    $stored = $this->entities->find($class, $id);

                    if ($stored instanceof $class) {
                        $this->entities->remove($stored);
                    }
                }
            }
            $prune($parts);
            $this->entities->flush();
            $this->ownership->save($set, $target);
        });
    }

    /** @param list<Record> $records
     * @return array<string, string> */
    private function target(DemoSet $set, array $records, SetHistory $history): array
    {
        $target = [];

        foreach ($records as $record) {
            $kind = array_search($record::class, self::TYPES, true);

            if (false === $kind) {
                throw new \LogicException('A historical record requires an ownership kind.');
            }
            $target[$this->ownership->key($set, (string) $kind, $record->id)] = $record->id;
        }

        foreach ($history->ids as $kind => $ids) {
            foreach ($ids as $id) {
                $target[$this->ownership->key($set, (string) $kind, $id)] = $id;
            }
        }

        return $target;
    }
}
