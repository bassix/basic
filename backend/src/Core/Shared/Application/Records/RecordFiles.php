<?php

declare(strict_types=1);

namespace App\Core\Shared\Application\Records;

/** Private files that belong to carried rows. */
interface RecordFiles
{
    public function store(): string;

    /** The private directory of the store. */
    public function root(): string;

    /** Regular expression for a path below the root; everything else is refused on import. */
    public function pattern(): string;

    /** Regular expression for a folder below the root. A store without folders has one that never matches. */
    public function folders(): string;

    /** @return iterable<string> paths below the root that the carried rows name */
    public function paths(): iterable;
}
