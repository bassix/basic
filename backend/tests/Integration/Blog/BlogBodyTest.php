<?php

declare(strict_types=1);

namespace App\Tests\Integration\Blog;

use App\Core\Blog\Application\BlogBody;
use App\Core\Media\Domain\MediaAsset;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Uid\Uuid;

#[Group('critical')]
final class BlogBodyTest extends KernelTestCase
{
    public function testPairedFigureResolvesOnlyPublicDerivativesWithOneAltCaptionAndLightGeometry(): void
    {
        $light = $this->asset();
        $dark = $this->asset();
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $darkAsset = $em->find(MediaAsset::class, $dark);
        self::assertInstanceOf(MediaAsset::class, $darkAsset);
        $darkAsset->alt = ['en' => 'PRIVATE-DARK-ALT'];
        $em->flush();
        $source = $this->block('bx-image', ['id' => $light, 'darkId' => $dark, 'caption' => 'Same caption']);
        $html = self::getContainer()->get(BlogBody::class)->toSafeHtml($source, 'en');
        $xpath = $this->xpath($html);
        self::assertSame(1.0, $xpath->evaluate('count(//img)'));
        self::assertSame(1.0, $xpath->evaluate('count(//figcaption)'));
        self::assertSame('Same caption', $xpath->evaluate('string(//figcaption)'));
        self::assertSame('Library <alt> & "quote"', $xpath->evaluate('string(//img/@alt)'));
        self::assertSame('640', $xpath->evaluate('string(//img/@width)'));
        self::assertSame('320', $xpath->evaluate('string(//img/@height)'));
        self::assertSame('(prefers-color-scheme: dark)', $xpath->evaluate('string((//source)[1]/@media)'));
        self::assertStringContainsString($dark, $xpath->evaluate('string((//source)[1]/@srcset)'));
        self::assertStringContainsString($light, $xpath->evaluate('string((//source)[2]/@srcset)'));
        self::assertStringContainsString($light, $xpath->evaluate('string(//img/@src)'));
        self::assertSame(0.0, $xpath->evaluate('count(//@style | //@onclick | //script)'));
        self::assertStringNotContainsString('PRIVATE-', $html);
        self::assertStringNotContainsString('/private/', $html);
    }

    public function testUnavailableDarkReferenceKeepsSingleImageMarkupAndMissingLightStillOmitsFigure(): void
    {
        $light = $this->asset();
        $private = $this->asset(true, false);
        $body = self::getContainer()->get(BlogBody::class);
        $single = $body->toSafeHtml($this->block('bx-image', ['id' => $light]), 'en');

        foreach ([$private, $this->asset(false), Uuid::v7()->toRfc4122()] as $unavailable) {
            $source = $this->block('bx-image', ['id' => $light, 'darkId' => $unavailable]);
            self::assertSame($single, $body->toSafeHtml($source, 'en'));
            self::assertSame('', trim($body->toSafeHtml($this->block('bx-image', ['id' => $unavailable, 'darkId' => $light]), 'en')));
        }
        self::assertStringNotContainsString('media=', $single);
    }

    public function testInvalidDarkRecordRemainsEscapedCodeAndSourceCannotExpandTheMediaPolicy(): void
    {
        $body = self::getContainer()->get(BlogBody::class);
        $invalid = $body->toSafeHtml($this->block('bx-image', ['id' => $this->asset(), 'darkId' => 'javascript:evil()']), 'en');
        self::assertStringContainsString('<pre><code', $invalid);
        self::assertSame(0.0, $this->xpath($invalid)->evaluate('count(//img | //source)'));
        $raw = '<picture><source media="all" srcset="javascript:evil() 640w" onclick="evil()">'
            . '<img src="/media/safe.webp" style="position:fixed" class="admin-overlay"></picture>';
        $html = $body->toSafeHtml($raw, 'en');
        self::assertSame(0.0, $this->xpath($html)->evaluate('count(//@media | //@srcset | //@style | //@onclick)'));
        self::assertStringNotContainsString('admin-overlay', $html);
        self::assertStringNotContainsString('evil()', $html);
    }

    public function testMediaCaptionsAndAltTextCannotBypassContactMasking(): void
    {
        $text = 'Reach canary-media@example.invalid or +49 211 7654321';
        $source = $this->block('bx-image', ['id' => $this->asset(), 'alt' => $text, 'caption' => $text]);
        $html = self::getContainer()->get(BlogBody::class)->toSafeHtml($source, 'en');
        $xpath = $this->xpath($html);
        self::assertSame('Reach  or ', $xpath->evaluate('string(//img/@alt)'));
        self::assertSame('Reach  or ', $xpath->evaluate('string(//figcaption)'));
    }

    public function testPipeTableKeepsStructureAndAlignmentWithoutUnsafeMarkup(): void
    {
        $source = "| Item | Count | Share |\n| :--- | ---: | :---: |\n| **Safe** | 2 | 50% |\n\n<script>evil()</script>\n\n<span style=\"color:red\" onclick=\"evil()\">Text</span>";
        $html = self::getContainer()->get(BlogBody::class)->toSafeHtml($source, 'en');
        $xpath = $this->xpath($html);

        self::assertSame(3.0, $xpath->evaluate('count(//table/thead/tr/th)'));
        self::assertSame(3.0, $xpath->evaluate('count(//table/tbody/tr/td)'));
        self::assertSame('Safe', $xpath->evaluate('string(//td[@align="left"]/strong)'));
        self::assertSame('Count', $xpath->evaluate('string(//th[@align="right"])'));
        self::assertSame('2', $xpath->evaluate('string(//td[@align="right"])'));
        self::assertSame('50%', $xpath->evaluate('string(//td[@align="center"])'));
        self::assertSame(0.0, $xpath->evaluate('count(//script | //style | //@style | //@onclick)'));
        self::assertStringNotContainsString('evil()', $html);
    }

    public function testResponsiveDerivativeMarkupAndPerInsertMetadataAreSafe(): void
    {
        $id = $this->asset();
        $source = $this->block('bx-image', ['id' => $id, 'alt' => 'Override <alt> & "quote"', 'caption' => 'Caption <script>literal</script>', 'align' => 'left', 'link' => 'https://example.invalid/target?a=1&b=2']);
        $html = self::getContainer()->get(BlogBody::class)->toSafeHtml($source, 'en');
        $xpath = $this->xpath($html);
        self::assertSame(1.0, $xpath->evaluate('count(//picture/source)'));
        self::assertSame(1.0, $xpath->evaluate('count(//picture/img)'));
        self::assertSame('640', $xpath->evaluate('string(//img/@width)'));
        self::assertSame('320', $xpath->evaluate('string(//img/@height)'));
        self::assertSame('lazy', $xpath->evaluate('string(//img/@loading)'));
        self::assertSame('Override <alt> & "quote"', $xpath->evaluate('string(//img/@alt)'));
        self::assertSame('Caption <script>literal</script>', $xpath->evaluate('string(//figcaption)'));
        self::assertSame('https://example.invalid/target?a=1&b=2', $xpath->evaluate('string(//figure/a/@href)'));
        self::assertSame('noopener noreferrer', $xpath->evaluate('string(//figure/a/@rel)'));
        self::assertStringContainsString('bx-post-image-left', $html);
        self::assertStringContainsString('320w', $xpath->evaluate('string(//img/@srcset)'));
        self::assertStringContainsString('640w', $xpath->evaluate('string(//source/@srcset)'));
        self::assertStringContainsString('100vw', $xpath->evaluate('string(//img/@sizes)'));
        self::assertStringStartsWith('auto, ', $xpath->evaluate('string(//img/@sizes)'));
        self::assertSame($xpath->evaluate('string(//img/@sizes)'), $xpath->evaluate('string(//source/@sizes)'));
        self::assertSame(0.0, $xpath->evaluate('count(//script)'));
        self::assertStringNotContainsString('PRIVATE-', $html);
        self::assertStringNotContainsString('/private/', $html);
    }

    public function testInheritedAltIsFreshWhileOverridesAndExplicitCaptionRemainIndependent(): void
    {
        $id = $this->asset();
        $body = self::getContainer()->get(BlogBody::class);
        $source = $this->block('bx-image', ['id' => $id]);
        self::assertSame('Library <alt> & "quote"', $this->xpath($body->toSafeHtml($source, 'en'))->evaluate('string(//img/@alt)'));
        self::assertSame(0.0, $this->xpath($body->toSafeHtml($source, 'en'))->evaluate('count(//figcaption)'));
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $em->getConnection()->update('media_asset', ['alt' => json_encode(['en' => 'Renamed live alt'], \JSON_THROW_ON_ERROR)], ['id' => $id]);
        self::assertSame('Renamed live alt', $this->xpath($body->toSafeHtml($source, 'en'))->evaluate('string(//img/@alt)'));
        $override = $this->block('bx-image', ['id' => $id, 'alt' => 'Explicit override', 'caption' => 'Explicit caption']);
        self::assertSame('Explicit override', $this->xpath($body->toSafeHtml($override, 'en'))->evaluate('string(//img/@alt)'));
        self::assertSame('Explicit caption', $this->xpath($body->toSafeHtml($override, 'en'))->evaluate('string(//figcaption)'));
    }

    public function testGalleryOrderAndMissingOrUnreadyImagesWithoutPlaceholders(): void
    {
        $one = $this->asset();
        $two = $this->asset();
        $processing = $this->asset(false);
        $source = $this->block('bx-gallery', ['items' => [['id' => $two, 'alt' => 'Second'], ['id' => $processing], ['id' => $one, 'alt' => 'First'], ['id' => Uuid::v7()->toRfc4122()]]]);
        $html = self::getContainer()->get(BlogBody::class)->toSafeHtml($source, 'en');
        $xpath = $this->xpath($html);
        self::assertSame(2.0, $xpath->evaluate('count(//figure)'));
        self::assertSame('Second', $xpath->evaluate('string((//img)[1]/@alt)'));
        self::assertSame('First', $xpath->evaluate('string((//img)[2]/@alt)'));
        self::assertStringContainsString('bx-post-gallery', $html);
        $empty = self::getContainer()->get(BlogBody::class)->toSafeHtml('Before' . "\n\n" . $this->block('bx-gallery', ['items' => [['id' => $processing]]]) . "\n\nAfter", 'en');
        self::assertStringNotContainsString('<figure', $empty);
        self::assertStringNotContainsString('<div', $empty);
        self::assertStringContainsString('<p>After</p>', $empty);
    }

    public function testGalleryLightboxIsOptInAndLinksOnlyThePublicRendition(): void
    {
        $id = $this->asset();
        $body = self::getContainer()->get(BlogBody::class);
        $plain = $body->toSafeHtml($this->block('bx-gallery', ['items' => [['id' => $id]]]), 'en');
        self::assertStringNotContainsString('lightbox', $plain);
        self::assertSame(0.0, $this->xpath($plain)->evaluate('count(//a)'));

        $html = $body->toSafeHtml($this->block('bx-gallery', ['lightbox' => true, 'items' => [['id' => $id], ['id' => $id, 'link' => 'https://example.com/x']]]), 'en');
        $xpath = $this->xpath($html);
        self::assertSame(1.0, $xpath->evaluate('count(//div[contains(@class,"bx-post-gallery-lightbox")])'));
        self::assertSame(1.0, $xpath->evaluate('count(//figure[contains(@class,"bx-post-image-lightbox")]/a)'));
        self::assertSame($xpath->evaluate('string((//img)[1]/@src)'), $xpath->evaluate('string(//figure[contains(@class,"bx-post-image-lightbox")]/a/@href)'));
        self::assertSame('https://example.com/x', $xpath->evaluate('string((//figure)[2]/a/@href)'));
        self::assertStringNotContainsString('PRIVATE-FILENAME', $html);
    }

    public function testSafeRawImagesSurviveButBlogMarkdownImagesStillRequireTheMediaProjection(): void
    {
        $id = $this->asset();
        $source = "<img src=\"/media/editorial.webp\" onerror=\"evil()\">\n\n<script>evil()</script>\n\n![outside](https://outside.invalid/image)\n\n" . $this->block('bx-image', ['id' => $id]);
        $html = self::getContainer()->get(BlogBody::class)->toSafeHtml($source, 'en');

        foreach (['evil()', 'onerror', 'outside.invalid', '<script', 'PRIVATE-'] as $forbidden) {
            self::assertStringNotContainsString($forbidden, $html);
        }
        self::assertSame(2.0, $this->xpath($html)->evaluate('count(//img)'));
        self::assertStringContainsString('src="/media/editorial.webp"', $html);
        $legal = self::getContainer()->get(\App\Core\Shared\Application\MarkdownRenderer::class)->toSafeHtml($source);
        self::assertSame(2.0, $this->xpath($legal)->evaluate('count(//img)'));
        self::assertStringNotContainsString('evil()', $legal);
        self::assertStringNotContainsString('<figure', $legal);
    }

    /**
     * A document is linked by its id (#2598): the page gets the address the document has now, so the link follows a
     * rename, and a document that is not public keeps the words and loses the link.
     */
    public function testADocumentLinkedByItsIdGetsItsPublicAddressAndLosesTheLinkWhileItIsNotPublic(): void
    {
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $body = self::getContainer()->get(BlogBody::class);
        $public = $this->document();
        $withdrawn = $this->document(released: false);
        $trashed = $this->document(trashed: true);
        $image = $this->asset();
        $unknown = Uuid::v7()->toRfc4122();
        $source = 'Read the [price *list*](media:' . $public . ' "PDF"), the [old list](media:' . $withdrawn . '), the [lost list](media:' . $trashed . '), '
            . 'a [picture](media:' . $image . '), [nothing](media:' . $unknown . '), [no id](media:price-list) and [the same](MEDIA:' . strtoupper($public) . ').';
        $html = $body->toSafeHtml($source, 'en');
        $xpath = $this->xpath($html);
        $address = '/media/' . $public . '/d1-' . str_repeat('c', 64) . '/document.pdf';
        self::assertSame(2.0, $xpath->evaluate('count(//a)'));
        $links = $xpath->query('//a');
        self::assertNotFalse($links);
        self::assertSame([$address, $address], array_map(static fn (object $link): string => $link instanceof \DOMElement ? $link->getAttribute('href') : '', iterator_to_array($links)));
        self::assertSame('price list', $xpath->evaluate('string(//a[1])'));
        self::assertSame(1.0, $xpath->evaluate('count(//a[1]/em)'));

        // The words of every other link stay, in their place; no `media:` target and no private word reaches the page.
        foreach (['the old list,', 'the lost list,', 'a picture,', 'nothing,', 'no id and'] as $words) {
            self::assertStringContainsString($words, $html);
        }

        foreach (['media:', 'MEDIA:', $withdrawn, $trashed, $image, $unknown, 'PRIVATE-'] as $forbidden) {
            self::assertStringNotContainsString($forbidden, $html);
        }

        // A rename moves the link without a change of the text; a withdrawal takes it away.
        $asset = $em->find(MediaAsset::class, $public);
        self::assertInstanceOf(MediaAsset::class, $asset);
        $asset->name('price-list-2027');
        $em->flush();
        self::assertStringContainsString('href="/media/' . $public . '/d1-' . str_repeat('c', 64) . '/price-list-2027.pdf"', $body->toSafeHtml($source, 'en'));
        $asset->decideRelease(null, ['fixture' => 'withdrawn']);
        $em->flush();
        $after = $body->toSafeHtml($source, 'en');
        self::assertSame(0.0, $this->xpath($after)->evaluate('count(//a)'));
        self::assertStringContainsString('Read the price <em>list</em>,', $after);
        self::assertStringNotContainsString($public, $after);
    }

    private function document(bool $released = true, bool $trashed = false): string
    {
        $asset = new MediaAsset(Uuid::v7()->toRfc4122(), str_repeat('c', 64), 'document');
        $asset->mime = 'application/pdf';
        $asset->title = ['en' => 'PRIVATE-TITLE-CANARY'];
        $asset->filename = 'PRIVATE-FILENAME-CANARY.pdf';
        $asset->markReady();

        if ($released || $trashed) {
            $asset->decideRelease([['name' => 'document', 'mime' => 'application/pdf', 'width' => 0, 'height' => 0, 'bytes' => 9, 'checksum' => $asset->hash]], ['fixture' => 'explicitly-approved-document']);
        }

        if ($trashed) {
            $asset->trash(['fixture' => 'trashed']);
        }
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $em->persist($asset);
        $em->flush();

        return $asset->id;
    }

    private function asset(bool $ready = true, bool $released = true): string
    {
        $asset = new MediaAsset(Uuid::v7()->toRfc4122(), str_repeat('a', 64));
        $asset->alt = ['en' => 'Library <alt> & "quote"'];
        $asset->caption = ['en' => 'PRIVATE-CAPTION-CANARY'];
        $asset->title = ['en' => 'PRIVATE-TITLE-CANARY'];
        $asset->filename = 'PRIVATE-FILENAME-CANARY.png';
        $asset->key = 'PRIVATE-KEY-CANARY-' . $asset->id;
        $asset->addVariant(320, 160, 20);
        $asset->addVariant(640, 320, 40);

        if ($ready) {
            $asset->markReady();

            if ($released) {
                \App\Tests\Support\ReleasedPreviewFixture::grant($asset);
            }
        }
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $em->persist($asset);
        $em->flush();

        return $asset->id;
    }

    /** @param array<string, mixed> $value */
    private function block(string $kind, array $value): string
    {
        return '```' . $kind . "\n" . json_encode($value, \JSON_THROW_ON_ERROR) . "\n```\n";
    }

    private function xpath(string $html): \DOMXPath
    {
        $document = new \DOMDocument();
        $document->loadHTML('<!doctype html><html><body>' . $html . '</body></html>', \LIBXML_NOERROR|\LIBXML_NOWARNING);

        return new \DOMXPath($document);
    }
}
