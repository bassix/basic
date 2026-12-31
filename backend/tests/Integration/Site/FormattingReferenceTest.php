<?php

declare(strict_types=1);

namespace App\Tests\Integration\Site;

use App\Core\Blog\Application\BlogBody;
use App\Core\Blog\Domain\BlogContent;
use App\Core\Shared\Application\MarkdownRenderer;
use PHPUnit\Framework\Attributes\DataProvider;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;

final class FormattingReferenceTest extends KernelTestCase
{
    private const array SECTIONS = ['headings', 'paragraphs', 'emphasis', 'links', 'image', 'unordered', 'ordered', 'tasks', 'quote', 'code', 'table', 'rule', 'escaping'];

    /** @return iterable<string, array{string}> */
    public static function locales(): iterable
    {
        foreach (BlogContent::LOCALES as $locale) {
            yield $locale => [$locale];
        }
    }

    #[DataProvider('locales')]
    public function testStyleguideSnapshotsComeFromTheRealContentRendererInAllSevenLanguages(string $locale): void
    {
        $renderer = self::getContainer()->get(MarkdownRenderer::class);
        $blog = self::getContainer()->get(BlogBody::class);

        /** @var array{formatting: array{examples: array<string, string>, samples: array<string, array{source: string, html: string}>}} $catalogue */
        $catalogue = json_decode((string) file_get_contents(__DIR__ . '/../../../../frontend/libs/core/i18n/' . $locale . '/styleguide.json'), true, 32, \JSON_THROW_ON_ERROR);

        self::assertSame(self::SECTIONS, array_keys($catalogue['formatting']['samples']));
        self::assertSame(self::SECTIONS, array_keys($catalogue['formatting']['examples']));

        foreach ($catalogue['formatting']['samples'] as $id => $sample) {
            self::assertSame($renderer->toSafeHtml($sample['source']), $sample['html'], $locale . ':' . $id);

            // Both public renderers share the CMS parser. Only blog images require the media library.
            if ('image' !== $id) {
                self::assertSame($blog->toSafeHtml($sample['source'], $locale), $sample['html'], $locale . ':blog:' . $id);
            }
        }
    }

    public function testFootnotesAreNotSupportedByTheConfiguredCmsParser(): void
    {
        $source = "A sentence with a footnote.[^1]\n\n[^1]: The footnote text.";
        $renderer = self::getContainer()->get(MarkdownRenderer::class);
        $html = $renderer->toSafeHtml($source);
        self::assertStringNotContainsString('<sup', $html);
        self::assertStringContainsString('[^1]', $html);
    }
}
