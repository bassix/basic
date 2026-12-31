<?php

declare(strict_types=1);

namespace App\Core\Media\Application;

/** Current positive public uses, distinct from usages that include drafts and invalid locales. */
interface PublicMediaUses
{
    public function revision(): string;

    /** @return list<array{assetId: string, source: string, sourceId: string, sourceVersion: int, locale: string, placement: string, bodyDigest: string, publishedAt: string, state: string}> */
    public function at(\DateTimeImmutable $time): array;
}
