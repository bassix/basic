<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

use Symfony\Component\DependencyInjection\Attribute\AutoconfigureTag;

#[AutoconfigureTag('app.palette')]
interface PaletteSource
{
    /** @return array<string,array{module:string,permission:string,titleOnly?:bool}> */
    public function scopes(string $model): array;

    /** @return iterable<int|string,array{title:string,meta:string,kind:string,route:string,telephone?:string}> Key by record to combine translations. */
    public function candidates(string $scope, string $needle): iterable;
}
