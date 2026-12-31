<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Core\Shared\Application\Records\CarriedRecords;
use App\Core\Shared\Application\Records\RecordTable;

/** A declaration as a build-out writes it. */
final readonly class DeclaredRecords implements CarriedRecords
{
    /** @var list<RecordTable> */
    private array $tables;

    public function __construct(RecordTable ...$tables)
    {
        $this->tables = array_values($tables);
    }

    public function tables(): array
    {
        return $this->tables;
    }
}
