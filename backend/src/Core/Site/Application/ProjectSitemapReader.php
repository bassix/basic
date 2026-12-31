<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

/** Adds validated project paths to the starter discovery results. */
interface ProjectSitemapReader
{
    /**
     * @param list<array{path: string, locale: string, alternates: list<array{locale: string, path: string}>}> $starter
     *
     * @return list<array{path: string, locale: string, alternates: list<array{locale: string, path: string}>}>
     */
    public function appendTo(array $starter): array;
}
