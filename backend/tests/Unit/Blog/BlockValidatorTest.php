<?php

declare(strict_types=1);

namespace App\Tests\Unit\Blog;

use App\Core\Content\Application\Blocks\BlockCatalog;
use App\Core\Content\Application\Blocks\BlockStore;
use App\Core\Content\Application\Blocks\BlockValidator;
use App\Core\Content\Application\Blocks\CtaBlock;
use App\Core\Content\Application\Blocks\GalleryBlock;
use App\Core\Content\Application\Blocks\ImageBlock;
use App\Core\Content\Application\Blocks\TextBlock;
use App\Core\Content\Domain\Block;
use App\Core\Content\Domain\BlockLink;
use App\Core\Media\Application\MediaReferences;
use App\Core\Shared\Application\Rejected;
use App\Core\Site\Application\PageTargets;
use App\Tests\Support\DemoBlock;
use App\Tests\Support\ExternalLinkBlockType;
use App\Tests\Support\NamedBlockType;
use App\Tests\Support\PageBlockType;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

/** The schema-driven write validation (R-32-01, R-32-60 to R-32-62) and the catalog naming rule (R-32-04). */
#[Group('critical')]
final class BlockValidatorTest extends TestCase
{
    private const string IMAGE = '0195f3a0-0000-7000-8000-000000000001';

    public function testValidBlocksAreNormalisedWithDefaults(): void
    {
        $blocks = $this->validator()->validate('c1', 'page', [
            ['type' => 'text', 'translations' => ['en' => ['body' => '## Hi'], 'de' => ['body' => 'Hallo']]],
            ['type' => 'image', 'shared' => ['media' => self::IMAGE], 'omittedIn' => ['de']],
            ['type' => 'x-demo', 'shared' => ['more' => 'https://example.org/a'], 'translations' => ['en' => ['heading' => 'Hero', 'cards' => [['title' => 'One', 'href' => '/one']]]]],
        ]);

        self::assertCount(3, $blocks);
        self::assertSame(['media' => self::IMAGE, 'variant' => 'full'], $blocks[1]->shared);
        self::assertSame(['de'], $blocks[1]->omittedIn);
        self::assertSame('light', $blocks[2]->shared['variant']);
        self::assertSame([], $blocks[0]->shared, 'The default width is not stored: a block from before the field stays as it is.');
        self::assertNotSame($blocks[0]->id, $blocks[1]->id);
    }

    public function testOnlyTheWideWidthIsStored(): void
    {
        $text = static fn (string $width): array => ['type' => 'text', 'shared' => ['width' => $width], 'translations' => ['en' => ['body' => 'x']]];
        $blocks = $this->validator()->validate('c1', 'page', [$text('normal'), $text('wide')]);

        self::assertSame([[], ['width' => 'wide']], array_column($blocks, 'shared'));
        self::assertSame([1, 1], array_column($blocks, 'version'));
    }

    #[DataProvider('refused')]
    public function testRefusesWithAPathAndACode(mixed $blocks, string $field, string $code, string $kind = 'page'): void
    {
        self::assertContains(['field' => $field, 'code' => $code], $this->violations($this->validator(), $blocks, $kind));
    }

    /** @return iterable<string, array{0: mixed, 1: string, 2: string, 3?: string}> */
    public static function refused(): iterable
    {
        yield 'unknown type' => [[['type' => 'script']], 'blocks.0.type', 'unknown_type'];

        yield 'unknown field' => [[['type' => 'text', 'translations' => ['en' => ['body' => 'x', 'style' => 'color:red']]]], 'blocks.0.translations.en.style', 'unknown_field'];

        yield 'shared field in a language' => [[['type' => 'image', 'shared' => ['media' => self::IMAGE], 'translations' => ['en' => ['media' => self::IMAGE]]]], 'blocks.0.translations.en.media', 'unknown_field'];

        yield 'javascript link' => [[['type' => 'x-demo', 'shared' => ['more' => 'javascript:alert(1)'], 'translations' => ['en' => ['heading' => 'x']]]], 'blocks.0.shared.more', 'invalid_link'];

        yield 'protocol relative link in an item' => [[['type' => 'x-demo', 'translations' => ['en' => ['heading' => 'x', 'cards' => [['title' => 't', 'href' => '//evil.example']]]]]], 'blocks.0.translations.en.cards.0.href', 'invalid_link'];

        yield 'unknown width' => [[['type' => 'text', 'shared' => ['width' => '1200px'], 'translations' => ['en' => ['body' => 'x']]]], 'blocks.0.shared.width', 'invalid'];

        yield 'too long' => [[['type' => 'x-demo', 'translations' => ['en' => ['heading' => str_repeat('a', 81)]]]], 'blocks.0.translations.en.heading', 'too_long'];

        yield 'control character' => [[['type' => 'x-demo', 'translations' => ['en' => ['heading' => "a\nb"]]]], 'blocks.0.translations.en.heading', 'invalid'];

        yield 'too many items' => [[['type' => 'x-demo', 'translations' => ['en' => ['heading' => 'x', 'cards' => array_fill(0, 7, ['title' => 't'])]]]], 'blocks.0.translations.en.cards', 'too_many'];

        yield 'media that is not a public image' => [[['type' => 'image', 'shared' => ['media' => '0195f3a0-0000-7000-8000-000000000002']]], 'blocks.0.shared.media', 'invalid_media'];

        yield 'required shared value' => [[['type' => 'image']], 'blocks.0.shared.media', 'required'];

        yield 'choice outside its list' => [[['type' => 'image', 'shared' => ['media' => self::IMAGE, 'variant' => 'huge']]], 'blocks.0.shared.variant', 'invalid'];

        yield 'unknown language' => [[['type' => 'text', 'translations' => ['xx' => ['body' => 'x']]]], 'blocks.0.translations', 'invalid'];

        yield 'a post has no blocks' => [[['type' => 'text', 'translations' => ['en' => ['body' => 'x']]]], 'blocks', 'page_only', 'post'];

        yield 'more than 60' => [array_fill(0, 61, ['type' => 'text']), 'blocks', 'too_many'];
    }

    public function testStoredBlockOfAnUnavailableTypeIsKeptUntouchedNeverDropped(): void
    {
        $orphan = new Block('0195f3a0-0000-7000-8000-0000000000aa', 'x-removed', 1, ['k' => 'v'], ['en' => ['t' => 'kept']]);
        $validator = $this->validator([$orphan]);

        // omitted by the client: appended again
        $saved = $validator->validate('c1', 'page', [['type' => 'text', 'translations' => ['en' => ['body' => 'x']]]]);
        self::assertSame($orphan, $saved[1]);

        // echoed with altered data: the stored block wins
        $saved = $validator->validate('c1', 'page', [['id' => $orphan->id, 'type' => 'x-removed', 'shared' => ['k' => 'changed']]]);
        self::assertSame([$orphan], $saved);

        // a new block with an unknown type is refused even if it names the same id of another type
        self::assertNotSame([], $this->violations($validator, [['id' => $orphan->id, 'type' => 'x-other']]));
    }

    public function testCatalogRefusesCoreShadowingAndBadNames(): void
    {
        foreach (['text', 'X-Demo', 'x-', 'hero'] as $bad) {
            try {
                new BlockCatalog([new NamedBlockType($bad)]);
                self::fail($bad);
            } catch (\LogicException) {
                self::addToAssertionCount(1);
            }
        }
        self::assertSame(['text', 'x-demo'], array_keys(new BlockCatalog([new TextBlock(), new DemoBlock()])->all()));
        $this->expectException(\LogicException::class);
        new BlockCatalog([new TextBlock(), new TextBlock()]);
    }

    #[DataProvider('links')]
    public function testLinkRule(string $link, bool $valid): void
    {
        self::assertSame($valid, BlockLink::valid($link));
    }

    /** @return iterable<string, array{string, bool}> */
    public static function links(): iterable
    {
        yield 'path' => ['/de/kontakt?x=1#a', true];

        yield 'https' => ['https://example.org/a', true];

        yield 'protocol relative' => ['//evil.example', false];

        yield 'backslash' => ['/\\evil.example', false];

        yield 'javascript' => ['javascript:alert(1)', false];

        yield 'data' => ['data:text/html;base64,AA', false];

        yield 'http' => ['http://example.org', false];

        yield 'mailto' => ['mailto:a@example.org', false];

        yield 'relative' => ['foo/bar', false];

        yield 'userinfo' => ['https://user@evil.example', false];

        yield 'control' => ["/a\nb", false];

        yield 'space' => ['/a b', false];
    }

    public function testAPageValueMustNameAnExistingPageUnlessTheSetImportDefersIt(): void
    {
        $id = '0195f3a0-0000-7000-8000-0000000000a1';
        $unknown = '0195f3a0-0000-7000-8000-0000000000ff';
        $row = static fn (string $target): array => [['type' => 'x-pagelink', 'shared' => ['target' => $target], 'translations' => ['en' => ['heading' => 'Go']]]];
        $validator = $this->validator();

        self::assertSame([], $this->violations($validator, $row($id)));
        self::assertContains(['field' => 'blocks.0.shared.target', 'code' => 'invalid_page'], $this->violations($validator, $row($unknown)));
        self::assertContains(['field' => 'blocks.0.shared.target', 'code' => 'invalid_page'], $this->violations($validator, $row('/en/contact')));
        // a content set creates its Pages after its blocks
        self::assertCount(1, $validator->validateForSet('c1', 'page', $row($unknown)));
        self::assertContains(['field' => 'blocks.0.shared.target', 'code' => 'invalid_page'], $this->violations($validator, $row($unknown)));
    }

    /** R-32-02, R-32-10: a gallery holds 2 to 24 images shared by all languages, each with its own alt text per language. */
    public function testAGalleryTakesTwoToTwentyFourSharedImagesWithAltPerLanguage(): void
    {
        $gallery = static fn (int $count, array $extra = []): array => [['type' => 'gallery', 'shared' => ['images' => array_map(static fn (): array => ['media' => self::IMAGE], range(1, $count))], 'translations' => [
            'en' => ['images' => array_map(static fn (int $n): array => ['alt' => 'Alt ' . $n] + $extra, range(1, $count))],
            'de' => ['images' => array_map(static fn (int $n): array => ['alt' => 'Alternativ ' . $n], range(1, $count))],
        ]]];
        $validator = $this->validator();

        self::assertContains(['field' => 'blocks.0.shared.images', 'code' => 'required'], $this->violations($validator, $gallery(1)));
        self::assertSame([], $this->violations($validator, $gallery(2)));
        self::assertSame([], $this->violations($validator, $gallery(24, ['caption' => 'Caption'])));
        self::assertContains(['field' => 'blocks.0.shared.images', 'code' => 'too_many'], $this->violations($validator, $gallery(25)));
        self::assertContains(['field' => 'blocks.0.translations.en.images.0.alt', 'code' => 'required'], $this->violations($validator, [['type' => 'gallery', 'shared' => ['images' => [['media' => self::IMAGE], ['media' => self::IMAGE]]], 'translations' => ['en' => ['images' => [[], ['alt' => 'B']]]]]]));
        self::assertContains(['field' => 'blocks.0.translations.en.images.0.media', 'code' => 'unknown_field'], $this->violations($validator, [['type' => 'gallery', 'shared' => ['images' => [['media' => self::IMAGE], ['media' => self::IMAGE]]], 'translations' => ['en' => ['images' => [['media' => self::IMAGE, 'alt' => 'A']]]]]]), 'The images are chosen once for every language.');

        $blocks = $validator->validate('c1', 'page', $gallery(2));
        self::assertCount(2, $blocks[0]->shared['images']);
        self::assertSame([['alt' => 'Alt 1'], ['alt' => 'Alt 2']], $blocks[0]->texts['en']['images']);
        self::assertSame([['alt' => 'Alternativ 1'], ['alt' => 'Alternativ 2']], $blocks[0]->texts['de']['images']);
    }

    /** R-32-10: a call to action stores one destination per language. */
    public function testACtaStoresItsDestinationPerLanguage(): void
    {
        $blocks = $this->validator()->validate('c1', 'page', [['type' => 'cta', 'translations' => ['en' => ['heading' => 'H', 'label' => 'Go', 'href' => '/en/contact'], 'de' => ['heading' => 'K', 'label' => 'Los', 'href' => '/de/kontakt']]]]);

        self::assertSame('/en/contact', $blocks[0]->texts['en']['href']);
        self::assertSame('/de/kontakt', $blocks[0]->texts['de']['href']);
        self::assertArrayNotHasKey('href', $blocks[0]->shared);
        self::assertContains(['field' => 'blocks.0.shared.href', 'code' => 'unknown_field'], $this->violations($this->validator(), [['type' => 'cta', 'shared' => ['href' => '/en/contact'], 'translations' => ['en' => ['heading' => 'H', 'label' => 'Go']]]]));
    }

    public function testExternalLinksKeepOptionalEmptyValuesAndValidateNestedFields(): void
    {
        $validator = $this->validator();
        $blocks = $validator->validate('c1', 'page', [['type' => 'x-external', 'shared' => ['source' => 'HTTPS://example.org/source', 'optional' => '', 'sources' => [['href' => 'https://example.org/item']]]]]);
        self::assertSame('HTTPS://example.org/source', $blocks[0]->shared['source']);
        self::assertArrayNotHasKey('optional', $blocks[0]->shared);
        self::assertContains(['field' => 'blocks.0.shared.sources.0.href', 'code' => 'invalid_link'], $this->violations($validator, [['type' => 'x-external', 'shared' => ['source' => 'https://example.org', 'sources' => [['href' => '/relative']]]]]));
        self::assertContains(['field' => 'blocks.0.shared.source', 'code' => 'required'], $this->violations($validator, [['type' => 'x-external', 'shared' => ['source' => '']]]));
    }

    /** @param list<Block> $stored */
    private function validator(array $stored = []): BlockValidator
    {
        $store = self::createStub(BlockStore::class);
        $store->method('find')->willReturn($stored);
        $media = self::createStub(MediaReferences::class);
        $media->method('publicImage')->willReturnCallback(static fn (?string $id): ?array => self::IMAGE === $id ? ['variants' => [], 'alt' => ''] : null);
        $media->method('publicDocumentByKey')->willReturn(null);

        $pages = self::createStub(PageTargets::class);
        $pages->method('exists')->willReturnCallback(static fn (string $id): bool => '0195f3a0-0000-7000-8000-0000000000a1' === $id);

        return new BlockValidator(new BlockCatalog([new TextBlock(), new ImageBlock(), new GalleryBlock(), new CtaBlock(), new DemoBlock(), new PageBlockType(), new ExternalLinkBlockType()]), $store, $media, $pages);
    }

    /** @return list<array<string, string>> */
    private function violations(BlockValidator $validator, mixed $blocks, string $kind = 'page'): array
    {
        try {
            $validator->validate('c1', $kind, $blocks);
        } catch (Rejected $rejected) {
            return $rejected->violations;
        }

        return [];
    }
}
