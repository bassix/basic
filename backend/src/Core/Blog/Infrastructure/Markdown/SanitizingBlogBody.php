<?php

declare(strict_types=1);

namespace App\Core\Blog\Infrastructure\Markdown;

use App\Core\Blog\Application\BlogBody;
use App\Core\Media\Application\MediaReferences;
use App\Core\Shared\Infrastructure\Markdown\InlineContactMasker;
use League\CommonMark\Extension\CommonMark\Node\Block\FencedCode;
use League\CommonMark\Extension\CommonMark\Node\Inline\Image;
use League\CommonMark\Renderer\HtmlRenderer;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\HtmlSanitizer\HtmlSanitizerInterface;

final readonly class SanitizingBlogBody implements BlogBody
{
    public function __construct(private BodyMediaBlocks $blocks, private MediaReferences $media, #[Autowire(service: 'html_sanitizer.sanitizer.blog')] private HtmlSanitizerInterface $sanitizer)
    {
    }

    public function toSafeHtml(string $markdown, string $locale): string
    {
        return $this->render($markdown, fn (array $ids): array => $this->media->publicImages($ids, $locale));
    }

    /** @param callable(list<string>): array<string, array{variants: list<array{url: string, width: int, height: int, mime: string}>, alt: string}> $imagesFor */
    public function render(string $markdown, callable $imagesFor): string
    {
        $contacts = new InlineContactMasker();
        $document = $this->blocks->document($markdown);
        $images = $imagesFor($this->blocks->ids($document));
        // A document is linked only while it is public, in the staff preview too: the preview shows what a visitor gets.
        $this->blocks->linkDocuments($document, $this->media->publicDocuments($this->blocks->documentIds($document)));
        $environment = $this->blocks->environment();
        $renderer = new BodyMediaRenderer($this->blocks, $images);
        $environment->addRenderer(FencedCode::class, $renderer, 100);
        $environment->addRenderer(Image::class, $renderer, 100);

        return $contacts->render($this->sanitizer->sanitize($contacts->maskHtml(new HtmlRenderer($environment)->renderDocument($document)->getContent())));
    }

    public function imageIds(string $markdown): array
    {
        return $this->blocks->ids($this->blocks->document($markdown));
    }

    public function linksAndCode(string $markdown): array
    {
        return $this->blocks->linksAndCode($this->blocks->document($markdown));
    }

    public function documentIds(string $markdown): array
    {
        return $this->blocks->documentIds($this->blocks->document($markdown));
    }
}
