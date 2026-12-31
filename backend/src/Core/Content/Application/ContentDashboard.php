<?php

declare(strict_types=1);

namespace App\Core\Content\Application;

/** Dashboard projection; null delegates to the v3 read. The caller checks blog.read. */
interface ContentDashboard
{
    /** @return array{pages:array<string,int>,posts:array<string,int>,truncated:bool,recent:list<array<string,mixed>>}|null */
    public function read(): ?array;
}
