<?php

declare(strict_types=1);

namespace App\Core\Media\Application;

use Symfony\Component\DependencyInjection\Attribute\AutoconfigureTag;

#[AutoconfigureTag('app.media_usage')]
interface MediaUsageProvider
{
    /** With permittedOnly=false, results are used only for a revision hash and never sent to the caller.
     * @return list<array{type: string, id: string, label: string, href: ?string}> */
    public function usages(string $assetId, bool $permittedOnly = true): array;
}
