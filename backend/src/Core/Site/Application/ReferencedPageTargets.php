<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

/** A bounded projection for the actual Page fields of a block group. */
interface ReferencedPageTargets extends PageTargets
{
    /** @param list<string> $ids
     * @return array<string,array{href:string,title:string}> */
    public function publicForIds(string $locale, array $ids): array;
}
