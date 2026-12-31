<?php

declare(strict_types=1);

namespace App\Tests\Unit\Media;

use App\Core\Media\Domain\MediaAsset;
use App\Core\Media\Domain\MediaFolder;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class MediaAssetTest extends TestCase
{
    public function testNewImportReturnsProcessingItemWithoutInternalFields(): void
    {
        $asset = new MediaAsset('019a56bc-1234-7000-8000-123456789abc', str_repeat('a', 64));
        self::assertSame([
            'id'           => $asset->id,
            'kind'         => 'image',
            'trashed'      => false,
            'width'        => 0,
            'height'       => 0,
            'variants'     => [],
            'releaseState' => 'protected', 'releaseRevision' => 0, 'releaseCurrent' => false, 'regeneration' => null, 'publicUrl' => null, 'publicName' => null, 'originalUrl' => '/api/admin/media/' . $asset->id . '/original',
            'alt'          => [],
            'title'        => [],
            'version'      => 1,
            'key'          => null,
            'status'       => 'processing',
            'caption'      => [], 'filename' => null, 'originalBytes' => null, 'mime' => null, 'uploadedAt' => null, 'folderId' => null, 'formerFolderName' => null,
            'origin'       => null,
        ], $asset->toItem());
        self::assertNull($asset->errorCode);
        self::assertFalse($asset->trashed);
    }

    public function testReadyItemContainsLocalizedMetadataAndPrivateVariants(): void
    {
        $asset = new MediaAsset('019a56bc-1234-7000-8000-123456789abc', str_repeat('a', 64), origin: 'project_gallery');
        $asset->width = 960;
        $asset->height = 480;
        $asset->alt = ['en' => 'A lake', 'de' => 'Ein See'];
        $asset->title = ['en' => 'Summer', 'de' => 'Sommer'];
        $asset->key = 'hero';
        $asset->formerFolderName = 'Previous folder';
        $asset->addVariant(480, 240, 1234);
        $asset->addVariant(960, 480, 2345);
        $asset->incrementVersion();
        $asset->markReady();
        self::assertSame([
            'id'       => $asset->id,
            'kind'     => 'image',
            'trashed'  => false,
            'width'    => 960,
            'height'   => 480,
            'variants' => [
                ['name' => 'w480', 'mime' => 'image/webp', 'width' => 480, 'height' => 240, 'bytes' => 1234, 'url' => '/api/admin/media/' . $asset->id . '/preview/v1-' . str_repeat('a', 64) . '/480.webp'],
                ['name' => 'w960', 'mime' => 'image/webp', 'width' => 960, 'height' => 480, 'bytes' => 2345, 'url' => '/api/admin/media/' . $asset->id . '/preview/v1-' . str_repeat('a', 64) . '/960.webp'],
            ],
            'releaseState' => 'protected', 'releaseRevision' => 0, 'releaseCurrent' => false, 'regeneration' => null, 'publicUrl' => null, 'publicName' => null, 'originalUrl' => '/api/admin/media/' . $asset->id . '/original',
            'alt'          => ['en' => 'A lake', 'de' => 'Ein See'],
            'title'        => ['en' => 'Summer', 'de' => 'Sommer'],
            'version'      => 2,
            'key'          => 'hero',
            'status'       => 'ready',
            'caption'      => [], 'filename' => null, 'originalBytes' => null, 'mime' => null, 'uploadedAt' => null, 'folderId' => null, 'formerFolderName' => 'Previous folder',
            'origin'       => 'project_gallery',
        ], $asset->toItem());
    }

    public function testFailedItemContainsOnlyTheErrorCodeAndNoVariants(): void
    {
        $asset = new MediaAsset('id', 'hash');
        $asset->addVariant(8, 8, 100);
        $asset->markFailed('image_invalid');
        self::assertSame('failed', $asset->toItem()['status']);
        self::assertSame(['code' => 'image_invalid'], $asset->toItem()['error'] ?? null);
        self::assertSame('image_invalid', $asset->errorCode);
        self::assertSame([], $asset->toItem()['variants']);
        self::assertArrayNotHasKey('errorCode', $asset->toItem());
        $asset->markReady();
        self::assertNull($asset->errorCode);
        self::assertArrayNotHasKey('error', $asset->toItem());
    }

    public function testRawExceptionTextCannotBecomeAnErrorCode(): void
    {
        $asset = new MediaAsset('id', 'hash');
        $this->expectException(\InvalidArgumentException::class);
        $asset->markFailed('Cannot read /private/canary.png');
    }

    public function testVersionCannotBeAssignedDirectly(): void
    {
        $asset = new MediaAsset('id', 'hash');
        self::assertTrue(new \ReflectionProperty($asset, 'version')->isPrivateSet());
        $asset->incrementVersion();
        $asset->incrementVersion();
        self::assertSame(3, $asset->version);
    }

    /** @return iterable<string, array{string}> */
    public static function kinds(): iterable
    {
        yield 'image' => ['image'];

        yield 'document' => ['document'];
    }

    #[DataProvider('kinds')]
    public function testTrashAndRestoreRetainTheAssetButRevokePublication(string $kind): void
    {
        $asset = new MediaAsset('id', str_repeat('a', 64), $kind);
        self::assertFalse($asset->trashed);
        $asset->folder = new MediaFolder('folder', null, 'Pictures', new \DateTimeImmutable('2026-11-26'));
        $asset->key = 'canary-key';
        $asset->filename = 'canary-file';
        $asset->title = ['en' => 'Canary title'];
        $asset->alt = ['en' => 'Canary alt'];
        $asset->caption = ['en' => 'Canary caption'];
        $mime = 'document' === $kind ? 'application/pdf' : 'image/png';
        $asset->mime = $mime;
        $asset->originalBytes = 123;
        $asset->uploadedAt = new \DateTimeImmutable('2026-11-26');
        $asset->addVariant(8, 8, 12);
        $asset->markReady();
        $verified = [['name' => 'w8', 'mime' => $mime, 'width' => 8, 'height' => 8, 'bytes' => 12, 'checksum' => str_repeat('b', 64)]];
        $asset->decideRelease($verified, ['kind' => 'release']);
        $retained = [$asset->id, $asset->hash, $asset->folder, $asset->key, $asset->filename, $asset->title, $asset->alt, $asset->caption, $asset->mime, $asset->originalBytes, $asset->uploadedAt, $asset->variants];
        $version = $asset->version;
        $asset->trash(['kind' => 'trash', 'actor' => 'canary-operator']);
        self::assertTrue($asset->trashed);
        self::assertSame($version + 1, $asset->version);
        self::assertSame(2, $asset->releaseRevision);
        self::assertSame(['kind' => 'trash', 'actor' => 'canary-operator'], $asset->releaseEvidence['decision'] ?? null);
        self::assertNull($asset->releasedProfile);
        self::assertNull($asset->releasedVariants);
        self::assertNull($asset->toItem()['publicUrl']);

        foreach (['trash', 'release', 'replace'] as $action) {
            try {
                match ($action) {
                    'trash'   => $asset->trash([]),
                    'release' => $asset->decideRelease($verified, []),
                    'replace' => $asset->replaceReleasedVariants($verified, []),
                };
                self::fail('An invalid transition must be refused.');
            } catch (\DomainException) {
                self::assertSame($version + 1, $asset->version);
                self::assertTrue($asset->trashed);
                self::assertNull($asset->releasedProfile);
            }
        }
        $asset->restore();
        self::assertFalse($asset->trashed);
        self::assertSame($version + 2, $asset->version);
        self::assertSame('protected', $asset->toItem()['releaseState']);
        self::assertNull($asset->toItem()['publicUrl']);
        self::assertSame($retained, [$asset->id, $asset->hash, $asset->folder, $asset->key, $asset->filename, $asset->title, $asset->alt, $asset->caption, $asset->mime, $asset->originalBytes, $asset->uploadedAt, $asset->variants]);

        try {
            $asset->restore();
            self::fail('An active asset cannot be restored.');
        } catch (\DomainException) {
            self::assertSame($version + 2, $asset->version);
        }
    }

    public function testProcessingAndRegenerationCannotRestoreOrRepublishTrashedImages(): void
    {
        $asset = new MediaAsset('id', str_repeat('a', 64));
        $asset->trash(['kind' => 'trash']);
        self::assertSame('processing', $asset->status);
        $asset->addVariant(8, 8, 12);
        $asset->markReady();
        self::assertTrue($asset->trashed);
        self::assertSame('ready', $asset->status);
        $asset->queueRegeneration('generation', 1);
        self::assertTrue($asset->startRegeneration('generation', 2));
        $asset->activateRegeneration('generation', 16, 16, [['width' => 16, 'height' => 16, 'bytes' => 20]]);
        self::assertTrue($asset->trashed);
        self::assertSame('ready', $asset->status);
        self::assertSame('protected', $asset->toItem()['releaseState']);
        self::assertNull($asset->toItem()['publicUrl']);
        $asset->markFailed('image_invalid');
        self::assertTrue($asset->trashed);
        $asset->restore();
        self::assertSame('failed', $asset->status);
        self::assertSame('image_invalid', $asset->errorCode);
    }
}
