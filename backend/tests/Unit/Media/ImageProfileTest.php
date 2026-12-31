<?php

declare(strict_types=1);

namespace App\Tests\Unit\Media;

use App\Core\Media\Domain\ImageProfile;
use App\Core\Media\Domain\MediaAsset;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class ImageProfileTest extends TestCase
{
    public function testPersistedManifestCarriesTheProfileWithoutRewritingLegacyAssets(): void
    {
        foreach (['v1', 'v2'] as $profile) {
            $asset = new MediaAsset('019a5ba0-0000-7000-8000-000000000090', str_repeat('a', 64));
            $asset->addVariant(480, 240, 123, $profile);
            $asset->alt = ['en' => 'A logo'];
            $asset->markReady();
            $snapshot = $asset->variants;
            self::assertSame($profile . '-' . $asset->hash, $asset->profile());
            $asset->decideRelease([['name' => 'w480', 'mime' => 'image/webp', 'width' => 480, 'height' => 240, 'bytes' => 123, 'checksum' => str_repeat('b', 64)]], []);
            self::assertSame($profile . '-' . $asset->hash, $asset->releasedProfile);
            self::assertSame($snapshot, $asset->variants);
            self::assertStringContainsString('/preview/' . $profile . '-', $asset->toItem()['variants'][0]['url']);
            self::assertStringContainsString('/' . $profile . '-', $asset->toItem()['publicUrl'] ?? '');
            $asset->decideRelease(null, []);
            self::assertNull($asset->toItem()['publicUrl']);
            self::assertSame($snapshot, $asset->variants);
        }
    }

    /** Only an earlier encoding of the same file moves to the released one (#2598); nothing else is "before" anything. */
    public function testOnlyAnEarlierEncodingOfTheSameFileIsBeforeAnother(): void
    {
        $hash = str_repeat('a', 64);
        $other = str_repeat('b', 64);
        self::assertTrue(ImageProfile::before('v1-' . $hash, 'v2-' . $hash));

        foreach ([['v2-' . $hash, 'v1-' . $hash], ['v1-' . $hash, 'v1-' . $hash], ['v2-' . $hash, 'v2-' . $hash], ['v1-' . $other, 'v2-' . $hash], ['v0-' . $hash, 'v2-' . $hash], ['v1-' . $hash, 'v3-' . $hash], ['v1-' . $hash, 'd1-' . $hash], ['', 'v2-' . $hash], ['v1-' . $hash, '']] as [$profile, $released]) {
            self::assertFalse(ImageProfile::before($profile, $released), $profile . ' before ' . $released);
        }
    }

    public function testUnknownMismatchedAndMixedManifestsFailClosed(): void
    {
        $hash = str_repeat('a', 64);
        $url = '/media/id/v1-' . $hash . '/480.webp';
        self::assertNull(ImageProfile::fromVariants('id', $hash, []));

        foreach ([str_replace('v1-', 'v3-', $url), str_replace('/id/', '/other/', $url), str_replace($hash, str_repeat('b', 64), $url), $url . '/manifest.json'] as $bad) {
            self::assertNull(ImageProfile::fromVariants('id', $hash, [['url' => $bad, 'width' => 480]]));
        }
        self::assertNull(ImageProfile::fromVariants('id', $hash, [['url' => $url, 'width' => 480], ['url' => str_replace('v1-', 'v2-', $url), 'width' => 480]]));
        self::assertFalse(ImageProfile::valid('v3-' . $hash, $hash));
    }
}
