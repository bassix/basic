<?php

declare(strict_types=1);

namespace App\Core\Content\Application;

/** Invoked by the navigation seeder only when the container selects v4. */
interface BaseContentSeed
{
    public const string HOME = '019b0000-0000-7000-8000-000000000001';
    public const string BLOG = '019b0000-0000-7000-8000-000000000002';

    public function seed(): void;
}
