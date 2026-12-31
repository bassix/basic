<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Application;

interface CampaignDocumentUses
{
    /** @return iterable<array{id:string,name:string,version:int,bodies:list<string>}> */
    public function candidates(string $assetId): iterable;
}
