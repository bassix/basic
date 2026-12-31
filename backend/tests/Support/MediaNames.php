<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Core\Media\Infrastructure\ReleaseName;
use App\Core\Site\Application\SiteBrand;
use App\Core\Site\Application\SiteBrandReader;

/** The naming place for a test that builds a media service by hand: no site, so no default language and all seven offered. */
final class MediaNames
{
    public static function plain(): ReleaseName
    {
        return new ReleaseName(new class() implements SiteBrandReader {
            public function __invoke(): ?SiteBrand
            {
                return null;
            }
        });
    }
}
