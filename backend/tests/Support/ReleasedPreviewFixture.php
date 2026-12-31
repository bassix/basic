<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Core\Media\Domain\MediaAsset;

/** A pre-approved grant for projection tests; real byte integrity is covered by MediaReleaseDeliveryTest. */
final class ReleasedPreviewFixture
{
    public static function grant(MediaAsset $asset): void
    {
        $variants = [];

        foreach ($asset->variants as $variant) {
            $variants[] = ['name' => $variant['name'], 'mime' => $variant['mime'], 'width' => $variant['width'], 'height' => $variant['height'], 'bytes' => $variant['bytes'], 'checksum' => str_repeat('a', 64)];
        }
        $asset->decideRelease($variants, ['fixture' => 'explicitly-approved-preview']);
    }
}
