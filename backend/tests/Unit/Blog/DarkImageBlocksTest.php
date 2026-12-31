<?php

declare(strict_types=1);

namespace App\Tests\Unit\Blog;

use App\Core\Blog\Application\BlogBody;
use App\Core\Content\Application\Blocks\BlockCatalog;
use App\Core\Content\Application\Blocks\BlockStore;
use App\Core\Content\Application\Blocks\BlockValidator;
use App\Core\Content\Application\Blocks\GalleryBlock;
use App\Core\Content\Application\Blocks\ImageBlock;
use App\Core\Content\Application\Blocks\PublicBlocks;
use App\Core\Content\Application\Blocks\TextImageBlock;
use App\Core\Media\Application\MediaReferences;
use App\Core\Shared\Application\Rejected;
use App\Tests\Support\FixedClock;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class DarkImageBlocksTest extends TestCase
{
    private const string LIGHT = '019abaaa-0000-7000-8000-000000000001';
    private const string DARK = '019abaaa-0000-7000-8000-000000000002';

    /** @return iterable<string, array{string, array<string, mixed>, array<string, mixed>}> */
    public static function pictures(): iterable
    {
        $pair = ['media' => self::LIGHT, 'darkMedia' => self::DARK];

        yield 'image' => ['image', $pair, ['alt' => 'Shared alt']];

        yield 'text and image' => ['textImage', $pair, ['body' => 'Text', 'alt' => 'Shared alt']];

        yield 'gallery' => ['gallery', ['images' => [$pair, $pair]], ['images' => [['alt' => 'First'], ['alt' => 'Second']]]];
    }

    /** @param array<string, mixed> $shared
     * @param array<string, mixed> $texts */
    #[DataProvider('pictures')]
    public function testV4ValidatesUpgradesAndProjectsBothReferencesWhileV3RefusesTheNewField(
        string $type,
        array $shared,
        array $texts,
    ): void {
        $store = self::createStub(BlockStore::class);
        $store->method('find')->willReturn([]);
        $media = self::createStub(MediaReferences::class);
        $image = ['variants' => [['url' => '/media/light.webp', 'width' => 80, 'height' => 40, 'mime' => 'image/webp']], 'alt' => 'Metadata'];
        $media->method('publicImage')->willReturn($image);
        // A withdrawn dark reference must not hide the required light image or disclose its identifier.
        $media->method('publicImages')->willReturn([self::LIGHT => $image]);
        $input = [['type' => $type, 'version' => 1, 'shared' => $shared, 'translations' => ['en' => $texts]]];
        $catalog = new BlockCatalog([new ImageBlock('v4'), new TextImageBlock('v4'), new GalleryBlock('v4')]);
        $validator = new BlockValidator($catalog, $store, $media);
        $blocks = $validator->validate('content', 'page', $input);
        self::assertSame(2, $blocks[0]->version);
        $projector = new PublicBlocks($catalog, $store, self::createStub(BlogBody::class), $media, new FixedClock(), pageModel: 'v4');
        self::assertSame([self::LIGHT, self::DARK], $projector->mediaIdsOf($blocks, 'en'));
        $out = $projector->project($blocks, 'en');
        self::assertCount(1, $out);
        $fields = 'gallery' === $type ? $out[0]['fields']['images'][0] : $out[0]['fields'];
        self::assertSame($image, $fields['media']);
        self::assertNull($fields['darkMedia']);
        self::assertStringNotContainsString(self::DARK, json_encode($out, JSON_THROW_ON_ERROR));

        $legacy = new BlockCatalog([new ImageBlock(), new TextImageBlock(), new GalleryBlock()]);

        try {
            new BlockValidator($legacy, $store, $media)->validate('content', 'page', $input);
            self::fail('V3 must refuse the v4-only dark image field.');
        } catch (Rejected $error) {
            self::assertContains('unknown_field', array_column($error->violations, 'code'));
        }
    }

    public function testTheOptionalDarkReferenceStillRequiresAReadyImage(): void
    {
        $store = self::createStub(BlockStore::class);
        $store->method('find')->willReturn([]);
        $media = self::createStub(MediaReferences::class);
        $media->method('publicImage')->willReturnCallback(
            static fn (?string $id): ?array => self::LIGHT === $id ? ['variants' => [], 'alt' => 'Light'] : null,
        );
        $validator = new BlockValidator(new BlockCatalog([new ImageBlock('v4')]), $store, $media);
        $light = ['type' => 'image', 'shared' => ['media' => self::LIGHT]];
        self::assertSame(['media' => self::LIGHT, 'variant' => 'full'], $validator->validate('content', 'page', [$light])[0]->shared);

        try {
            $validator->validate('content', 'page', [[...$light, 'shared' => ['media' => self::LIGHT, 'darkMedia' => self::DARK]]]);
            self::fail('An unavailable dark image must be refused.');
        } catch (Rejected $error) {
            self::assertSame([['field' => 'blocks.0.shared.darkMedia', 'code' => 'invalid_media']], $error->violations);
        }
    }
}
