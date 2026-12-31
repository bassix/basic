<?php

declare(strict_types=1);

namespace App\Tests\Unit\Blog;

use App\Core\Blog\Application\BlogBody;
use App\Core\Content\Application\Blocks\BlockCatalog;
use App\Core\Content\Application\Blocks\BlockStore;
use App\Core\Content\Application\Blocks\CtaBlock;
use App\Core\Content\Application\Blocks\EmbedBlock;
use App\Core\Content\Application\Blocks\GalleryBlock;
use App\Core\Content\Application\Blocks\ImageBlock;
use App\Core\Content\Application\Blocks\PublicBlocks;
use App\Core\Content\Application\Blocks\QuoteBlock;
use App\Core\Content\Application\Blocks\TextBlock;
use App\Core\Content\Application\Blocks\TextImageBlock;
use App\Core\Content\Domain\Block;
use App\Core\Media\Application\MediaReferences;
use App\Core\Site\Application\PageTargets;
use App\Tests\Support\DemoBlock;
use App\Tests\Support\PageBlockType;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

/** R-32-50: the public block is a positive allowlist of the fields its type declares, and renders nothing it cannot vouch for. */
#[Group('critical')]
final class PublicBlocksTest extends TestCase
{
    /** One valid block per registered type, so the allowlist is checked on a block that really is emitted. */
    public function testEveryRegisteredTypeExposesOnlyItsDeclaredFields(): void
    {
        $embed = 'https://www.youtube-nocookie.com/embed/abcdefghijk';
        $pictures = [['alt' => 'One'], ['alt' => 'Two']];
        $valid = [
            'text'       => [[], ['body' => 'Hi']],
            'image'      => [['media' => 'm1', 'variant' => 'full'], ['alt' => 'Alt']],
            'gallery'    => [['variant' => 'grid', 'images' => [['media' => 'm1'], ['media' => 'm2']]], ['images' => $pictures]],
            'textImage'  => [['media' => 'm1', 'variant' => 'right'], ['body' => 'Hi', 'alt' => 'Alt']],
            'quote'      => [['source' => '/en/about'], ['quote' => 'Q', 'author' => 'A']],
            'cta'        => [['variant' => 'primary'], ['heading' => 'H', 'label' => 'Go', 'href' => '/en/contact']],
            'embed'      => [['url' => $embed, 'variant' => 'wide'], ['title' => 'T']],
            'x-demo'     => [['more' => '/en/more', 'variant' => 'light'], ['heading' => 'H']],
            'x-pagelink' => [[], ['heading' => 'Go']],
        ];
        $catalog = $this->catalog();

        self::assertEqualsCanonicalizing(array_keys($valid), array_keys($catalog->all()), 'Every registered type has a valid fixture.');

        foreach ($catalog->all() as $name => $type) {
            $declared = array_map(static fn (\App\Core\Content\Domain\BlockField $field): string => $field->name, $type->fields());
            // the valid values plus noise that must never come out
            $noise = ['secret' => 'x', 'bodyMarkdown' => 'raw', 'omittedIn' => ['en']];
            [$shared, $texts] = $valid[$name];
            $out = $this->projector()->project([new Block('id-' . $name, $name, $type->version(), $noise + $shared, ['en' => $noise + $texts])], 'en');

            self::assertCount(1, $out, $name . ' is public with its valid values.');
            self::assertSame([], array_diff(array_keys($out[0]['fields']), $declared), $name);
            self::assertSame([], array_diff(array_keys($out[0]), ['id', 'type', 'variant', 'fields']), $name);
            self::assertStringNotContainsString('secret', json_encode($out, \JSON_THROW_ON_ERROR));
            self::assertStringNotContainsString('raw', json_encode($out, \JSON_THROW_ON_ERROR));
        }
    }

    /** R-32-02, R-32-10: the images and their order are the same in every language; alt text and caption are per language. */
    public function testAGalleryHasTheSameImagesInEveryLanguageAndItsOwnTextsPerLanguage(): void
    {
        $shared = static fn (int $count): array => ['variant' => 'grid', 'images' => array_map(static fn (int $n): array => ['media' => 'm' . $n], range(1, $count))];
        $texts = static fn (array $alts, ?string $caption = null): array => ['images' => array_map(static fn (?string $alt): array => array_filter(['alt' => $alt, 'caption' => $caption], static fn (?string $v): bool => null !== $v), $alts)];
        $project = fn (array $shared, array $translations, string $locale = 'en'): array => $this->projector()->project([new Block('g', 'gallery', 1, $shared, $translations)], $locale);
        $both = ['en' => $texts(['One', 'Two'], 'Caption'), 'de' => $texts(['Eins', 'Zwei'])];

        // selected once (the shared list), both languages show the same two images with their own texts
        $en = $project($shared(2), $both, 'en')[0]['fields']['images'];
        $de = $project($shared(2), $both, 'de')[0]['fields']['images'];
        self::assertSame(['One', 'Two'], array_column($en, 'alt'));
        self::assertSame(['Eins', 'Zwei'], array_column($de, 'alt'));
        self::assertSame('Caption', $en[0]['caption']);
        self::assertNull($de[0]['caption']);
        self::assertSame(array_column($en, 'media'), array_column($de, 'media'), 'The same images in the same order.');

        self::assertSame([], $project($shared(2), ['de' => $both['de']], 'en'), 'A language without its texts has no gallery');
        self::assertSame([], $project($shared(1), ['en' => $texts(['One'])]), 'one image is not a gallery');
        self::assertSame([], $project($shared(2), ['en' => $texts(['One', null])]), 'an image without alt is left out, one image remains');
        self::assertCount(24, $project($shared(24), ['en' => $texts(array_map(static fn (int $n): string => 'Alt ' . $n, range(1, 24)))])[0]['fields']['images']);
    }

    /** R-32-10: the destination of a call to action belongs to the language, so a German address never reaches the English page. */
    public function testACtaKeepsItsOwnDestinationPerLanguage(): void
    {
        $block = new Block('c', 'cta', 1, ['variant' => 'primary'], ['en' => ['heading' => 'H', 'label' => 'Go', 'href' => '/en/contact'], 'de' => ['heading' => 'K', 'label' => 'Los', 'href' => '/de/kontakt'], 'fr' => ['heading' => 'F', 'label' => 'Aller']]);

        self::assertSame('/en/contact', $this->projector()->project([$block], 'en')[0]['fields']['href']);
        self::assertSame('/de/kontakt', $this->projector()->project([$block], 'de')[0]['fields']['href']);
        self::assertSame([], $this->projector()->project([$block], 'fr'), 'a language without its own address has no button');
    }

    public function testNothingRendersForUnknownNewerOmittedOrIncompleteBlocks(): void
    {
        $text = ['en' => ['body' => 'Hi']];
        $out = $this->projector()->project([
            new Block('a', 'x-gone', 1, [], $text),
            new Block('b', 'text', 2, [], $text),
            new Block('c', 'text', 1, [], $text, ['en']),
            new Block('d', 'text', 1, [], ['de' => ['body' => 'Hallo']]),
            new Block('e', 'text', 1, [], $text),
        ], 'en');

        self::assertSame(['e'], array_column($out, 'id'));
        self::assertSame(['body' => ['html' => '<p>Hi</p>'], 'width' => null], $out[0]['fields'], 'A block stored before the width existed is public without one.');
    }

    public function testOneMediaBatchPreservesContentOwnershipAndOmitsWithdrawnImagesAndIncompleteGalleries(): void
    {
        $media = $this->createMock(MediaReferences::class);
        $media->expects(self::never())->method('publicImage');
        $image = ['variants' => [['url' => '/media/released.webp', 'width' => 160, 'height' => 80, 'mime' => 'image/webp']], 'alt' => 'Released'];
        $media->expects(self::once())->method('publicImages')->with(['released', 'withdrawn'], 'en')->willReturn(['released' => $image]);
        $projector = new PublicBlocks($this->catalog(), self::createStub(BlockStore::class), self::createStub(BlogBody::class), $media, new \App\Tests\Support\FixedClock());
        $out = $projector->projectGroups([
            'first-content'  => [new Block('image', 'image', 1, ['media' => 'released', 'variant' => 'full'], [])],
            'second-content' => [
                new Block('image', 'image', 1, ['media' => 'withdrawn', 'variant' => 'full'], []),
                new Block('gallery', 'gallery', 1, ['variant' => 'grid', 'images' => [['media' => 'released'], ['media' => 'withdrawn']]], ['en' => ['images' => [['alt' => 'One'], ['alt' => 'Two']]]]),
            ],
        ], 'en');

        self::assertSame(['image'], array_column($out['first-content'], 'id'));
        self::assertSame($image, $out['first-content'][0]['fields']['media']);
        self::assertSame([], $out['second-content']);
    }

    public function testAStoredUnsafeLinkIsDroppedOnRender(): void
    {
        $out = $this->projector()->project([new Block('a', 'x-demo', 1, ['more' => 'javascript:alert(1)'], ['en' => ['heading' => 'H', 'cards' => [['title' => 't', 'href' => '//evil.example']]]])], 'en');

        self::assertNull($out[0]['fields']['more']);
        self::assertNull($out[0]['fields']['cards'][0]['href']);
    }

    /** R-32-66: what a stored value cannot vouch for never reaches the public HTML, whatever got into the row. */
    public function testStoredUnsafeLinksAndForeignEmbedsOfTheCoreTypesNeverGoPublic(): void
    {
        $out = $this->projector()->project([
            new Block('cta', 'cta', 1, [], ['en' => ['heading' => 'H', 'label' => 'Go', 'href' => 'javascript:alert(1)']]),
            new Block('cta2', 'cta', 1, [], ['en' => ['heading' => 'H', 'label' => 'Go', 'href' => '//evil.example']]),
            new Block('cta3', 'cta', 1, ['variant' => 'primary'], ['en' => ['heading' => 'H', 'label' => 'Go', 'href' => '/en/contact']]),
            new Block('quote', 'quote', 1, ['source' => '//evil.example'], ['en' => ['quote' => 'Q']]),
            new Block('e1', 'embed', 1, ['url' => 'https://evil.example/embed/abcdefghijk'], ['en' => ['title' => 'T']]),
            new Block('e2', 'embed', 1, ['url' => 'https://www.youtube-nocookie.com/embed/abcdefghijk?autoplay=1'], ['en' => ['title' => 'T']]),
            new Block('e3', 'embed', 1, ['url' => 'https://www.youtube-nocookie.com/embed/abcdefghijk', 'variant' => 'wide'], ['en' => ['title' => 'T']]),
        ], 'en');

        self::assertSame(['cta3', 'quote', 'e3'], array_column($out, 'id'), 'A required link or embed that fails the rule leaves no block.');
        self::assertNull($out[1]['fields']['source']);
        self::assertStringNotContainsString('evil', json_encode($out, \JSON_THROW_ON_ERROR));
    }

    public function testAPageFieldBecomesTheAddressAndNameInTheLanguageAndNothingForAnUnpublishedPage(): void
    {
        $open = '0195f3a0-0000-7000-8000-0000000000a1';
        $draft = '0195f3a0-0000-7000-8000-0000000000a2';
        $pages = self::createStub(PageTargets::class);
        $pages->method('public')->willReturnCallback(static fn (string $locale): array => 'de' === $locale ? [$open => ['href' => '/de/kontakt', 'title' => 'Kontakt']] : [$open => ['href' => '/en/contact', 'title' => 'Contact']]);
        $projector = $this->projector($pages);
        $block = static fn (string $target): Block => new Block('a', 'x-pagelink', 1, ['target' => $target], ['en' => ['heading' => 'Go'], 'de' => ['heading' => 'Los']]);

        self::assertSame(['href' => '/en/contact', 'title' => 'Contact'], $projector->project([$block($open)], 'en')[0]['fields']['target']);
        self::assertSame(['href' => '/de/kontakt', 'title' => 'Kontakt'], $projector->project([$block($open)], 'de')[0]['fields']['target']);
        self::assertNull($projector->project([$block($draft)], 'en')[0]['fields']['target'], 'a Page that is not public has no address');
        self::assertNull($projector->project([$block('0195f3a0-0000-7000-8000-0000000000ff')], 'en')[0]['fields']['target']);
    }

    public function testMediaIdsListTheImagesOfTheBlocksPublicInTheLanguage(): void
    {
        $store = self::createStub(BlockStore::class);
        $store->method('find')->willReturn([
            new Block('a', 'x-demo', 1, ['flyer' => 'catalogue'], ['en' => ['heading' => 'H', 'cards' => [['title' => 't', 'photo' => 'photo-in-card']]]]),
            new Block('b', 'image', 1, ['media' => 'plain-image'], [], ['de'], visibleFrom: new \DateTimeImmutable('2099-01-01T00:00:00Z')),
            new Block('c', 'image', 1, ['media' => 'plain-image'], [], visibleUntil: new \DateTimeImmutable('2000-01-01T00:00:00Z')),
            new Block('d', 'x-demo', 1, [], ['en' => ['cards' => [['title' => 't', 'photo' => 'headless']]]]),
            new Block('e', 'x-gone', 1, ['media' => 'unknown-type'], []),
        ]);
        $projector = new PublicBlocks(new BlockCatalog([new TextBlock(), new ImageBlock(), new DemoBlock()]), $store, self::createStub(BlogBody::class), self::createStub(MediaReferences::class), new \App\Tests\Support\FixedClock());

        // the card photo of the complete block and the image block of the language; the incomplete block (no heading) and the unknown type count for nothing
        self::assertSame(['photo-in-card', 'plain-image'], $projector->mediaIds('c1', 'en'));
        // German: the card block has no German heading, block b is omitted there, block c shows the same image
        self::assertSame(['plain-image'], $projector->mediaIds('c1', 'de'));
    }

    public function testV4CompletenessDoesNotChangeExistingV3Rendering(): void
    {
        $block = new Block('blank', 'quote', 1, [], ['en' => ['quote' => '   ']]);
        $legacy = $this->projector()->project([$block], 'en');

        self::assertSame(['blank'], array_column($legacy, 'id'));
        self::assertSame('   ', $legacy[0]['fields']['quote']);
        self::assertSame([], $this->projector(model: 'v4')->project([$block], 'en'));
        self::assertFalse($this->projector(model: 'v4')->hasContent([$block], 'en'));
    }

    private function projector(?PageTargets $pages = null, string $model = 'v3'): PublicBlocks
    {
        $body = self::createStub(BlogBody::class);
        $body->method('toSafeHtml')->willReturnCallback(static fn (string $md): string => '<p>' . strip_tags($md) . '</p>');
        $media = self::createStub(MediaReferences::class);
        $media->method('publicImages')->willReturnCallback(static fn (array $ids): array => array_fill_keys(array_map(strtolower(...), $ids), ['variants' => [], 'alt' => 'a']));

        return new PublicBlocks($this->catalog(), self::createStub(BlockStore::class), $body, $media, new \App\Tests\Support\FixedClock(), null, $pages, $model);
    }

    private function catalog(): BlockCatalog
    {
        return new BlockCatalog([new TextBlock(), new ImageBlock(), new GalleryBlock(), new TextImageBlock(), new CtaBlock(), new QuoteBlock(), new EmbedBlock(), new DemoBlock(), new PageBlockType()]);
    }
}
