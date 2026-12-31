<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Application;

use App\Core\Newsletter\Domain\Segment;

interface Segments
{
    /** @return list<Segment> ordered by name */
    public function all(): array;

    public function byId(string $id): ?Segment;

    public function save(Segment $segment): void;

    public function remove(Segment $segment): void;
}
