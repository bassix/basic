<?php

declare(strict_types=1);

namespace App\Tests\Unit\Media;

use App\Core\Media\Application\MediaReleaseRules;
use App\Core\Media\Domain\MediaAsset;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class MediaReleaseRulesTest extends TestCase
{
    public function testAReleaseNeedsReadyFilesAndAWrittenDescriptionNeverAFileName(): void
    {
        $item = ['kind' => 'image', 'status' => 'ready', 'alt' => [], 'title' => [], 'filename' => null];
        self::assertSame('alt_missing', MediaReleaseRules::refusal($item));
        self::assertSame('alt_missing', MediaReleaseRules::refusal(array_replace($item, ['title' => ['en' => 'Title']])));
        self::assertSame('alt_missing', MediaReleaseRules::refusal(array_replace($item, ['filename' => 'summer-trip.png'])));
        self::assertSame('alt_missing', MediaReleaseRules::refusal(array_replace($item, ['alt' => ['en' => ' ']])));
        self::assertNull(MediaReleaseRules::refusal(array_replace($item, ['alt' => ['de' => 'Sommerreise']])));
        self::assertSame('not_ready', MediaReleaseRules::refusal(array_replace($item, ['status' => 'processing', 'filename' => 'photo.png'])));
        self::assertSame('state_conflict', MediaReleaseRules::refusal(array_replace($item, ['trashed' => true])));
        $document = array_replace($item, ['kind' => 'document', 'filename' => 'file.pdf']);
        self::assertSame('alt_missing', MediaReleaseRules::refusal($document));
        self::assertNull(MediaReleaseRules::refusal(array_replace($document, ['title' => ['en' => 'Price list']])));
    }

    /** The entity refuses a first release without a description, whoever calls it; a public medium keeps its release. */
    public function testTheEntityReleasesNothingUndescribedAndRenewsAPublicRelease(): void
    {
        $asset = new MediaAsset('0190aaaa-0000-7000-8000-0000000000e1', str_repeat('a', 64));
        $asset->addVariant(8, 8, 10);
        $asset->markReady();
        $released = [['name' => 'w8', 'mime' => 'image/webp', 'width' => 8, 'height' => 8, 'bytes' => 10, 'checksum' => str_repeat('b', 64)]];

        try {
            $asset->decideRelease($released, []);
            self::fail('Released without an alt text.');
        } catch (\DomainException) {
            self::assertNull($asset->releasedProfile);
        }
        $asset->alt = ['en' => 'A logo'];
        $asset->decideRelease($released, []);
        $asset->alt = [];
        $asset->decideRelease($released, []);
        self::assertNotNull($asset->releasedProfile);
    }
}
