<?php

declare(strict_types=1);

namespace App\Core\Blog\Infrastructure\Markdown;

use App\Core\Shared\Domain\ContentContacts;
use League\CommonMark\Extension\CommonMark\Node\Block\FencedCode;
use League\CommonMark\Extension\CommonMark\Node\Inline\Image;
use League\CommonMark\Extension\CommonMark\Renderer\Block\FencedCodeRenderer;
use League\CommonMark\Node\Node;
use League\CommonMark\Renderer\ChildNodeRendererInterface;
use League\CommonMark\Renderer\NodeRendererInterface;
use League\CommonMark\Util\HtmlElement;
use Symfony\Component\DependencyInjection\Attribute\Exclude;

/**
 * @phpstan-import-type BodyImage from BodyMediaBlocks
 *
 * @phpstan-type PublicImage array{variants: list<array{url: string, width: int, height: int, mime: string}>, alt: string}
 */
#[Exclude]
final readonly class BodyMediaRenderer implements NodeRendererInterface
{
    /** @param array<string, PublicImage> $images */
    public function __construct(private BodyMediaBlocks $blocks, private array $images)
    {
    }

    public function render(Node $node, ChildNodeRendererInterface $childRenderer): \Stringable|string
    {
        // Source URLs never bypass the public media projection or introduce a tracking image.
        if ($node instanceof Image) {
            return '';
        }

        if (!$node instanceof FencedCode) {
            throw new \InvalidArgumentException('Unsupported blog media node.');
        }
        $block = $this->blocks->block($node);

        if (null === $block) {
            return new FencedCodeRenderer()->render($node, $childRenderer);
        }
        $figures = [];

        foreach ($block['items'] as $item) {
            $image = $this->images[$item['id']] ?? null;

            if (null !== $image && [] !== $image['variants']) {
                $figures[] = $this->figure($item, $image, $block['gallery'], $block['lightbox']);
            }
        }

        return [] === $figures ? '' : ($block['gallery'] ? new HtmlElement('div', ['class' => $block['lightbox'] ? 'bx-post-gallery bx-post-gallery-lightbox' : 'bx-post-gallery'], implode('', $figures)) : implode('', $figures));
    }

    /** @param BodyImage $item
     * @param PublicImage $image */
    private function figure(array $item, array $image, bool $gallery, bool $lightbox): string
    {
        $variants = $image['variants'];

        if ([] === $variants) {
            return '';
        }
        usort($variants, static fn (array $a, array $b): int => $a['width'] <=> $b['width']);
        $fallback = array_last($variants);
        $groups = $this->candidateGroups($variants);
        $sizes = 'auto, ' . ($gallery || 'full' !== $item['align'] ? '(min-width: 48rem) 22.5rem, 100vw' : '(min-width: 48rem) 45rem, 100vw');
        $sources = $this->darkSources($item, $sizes);

        foreach ($groups as $mime => $candidates) {
            $sources[] = new HtmlElement('source', ['type' => $mime, 'srcset' => implode(', ', $candidates), 'sizes' => $sizes], '', true);
        }
        $sources[] = new HtmlElement('img', ['src' => $fallback['url'], 'srcset' => implode(', ', $groups[$fallback['mime']]), 'sizes' => $sizes, 'width' => (string) $fallback['width'], 'height' => (string) $fallback['height'], 'alt' => ContentContacts::omit($item['alt'] ?? $image['alt']), 'loading' => 'lazy', 'decoding' => 'async'], '', true);
        $picture = (string) new HtmlElement('picture', [], $sources);

        $viewer = false;

        if ('' !== ($item['link'] ?? '')) {
            $picture = (string) new HtmlElement('a', ['href' => $item['link']], $picture);
        } elseif ($lightbox) {
            // Without JavaScript the thumbnail is a plain link to the largest public rendition, never the original.
            $picture = (string) new HtmlElement('a', ['href' => $fallback['url']], $picture);
            $viewer = true;
        }
        $caption = ContentContacts::omit($item['caption'] ?? '');

        if ('' !== $caption) {
            $picture .= new HtmlElement('figcaption', [], htmlspecialchars($caption, \ENT_QUOTES|\ENT_SUBSTITUTE, 'UTF-8'));
        }

        return (string) new HtmlElement('figure', ['class' => 'bx-post-image bx-post-image-' . $item['align'] . ($viewer ? ' bx-post-image-lightbox' : '')], $picture);
    }

    /** Both references use the same public/authorized-preview projection; an unavailable dark image falls back to light.
     * @param BodyImage $item
     *
     * @return list<HtmlElement> */
    private function darkSources(array $item, string $sizes): array
    {
        $image = isset($item['darkId']) ? ($this->images[$item['darkId']] ?? null) : null;

        if (null === $image) {
            return [];
        }
        $variants = $image['variants'];
        usort($variants, static fn (array $a, array $b): int => $a['width'] <=> $b['width']);
        $groups = $this->candidateGroups($variants);
        $sources = [];

        foreach ($groups as $mime => $candidates) {
            $sources[] = new HtmlElement('source', [
                'media'  => '(prefers-color-scheme: dark)',
                'type'   => $mime,
                'srcset' => implode(', ', $candidates),
                'sizes'  => $sizes,
            ], '', true);
        }

        return $sources;
    }

    /** @param list<array{url: string, width: int, height: int, mime: string}> $variants
     * @return array<string, list<string>> */
    private function candidateGroups(array $variants): array
    {
        $groups = [];

        foreach ($variants as $variant) {
            $groups[$variant['mime']][] = $variant['url'] . ' ' . $variant['width'] . 'w';
        }

        return $groups;
    }
}
