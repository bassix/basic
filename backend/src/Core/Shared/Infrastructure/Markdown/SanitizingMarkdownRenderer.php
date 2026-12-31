<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure\Markdown;

use App\Core\Shared\Application\MarkdownRenderer;
use League\CommonMark\Parser\MarkdownParser;
use League\CommonMark\Renderer\HtmlRenderer;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\HtmlSanitizer\HtmlSanitizerInterface;

/**
 * CommonMark with GFM extras and editorial HTML, contact masking, then the allowlist sanitizer as the last gate.
 * Only trusted contact spans are inserted after sanitizing (R-95-05a).
 */
final readonly class SanitizingMarkdownRenderer implements MarkdownRenderer
{
    public function __construct(#[Autowire(service: 'html_sanitizer.sanitizer.content')] private HtmlSanitizerInterface $sanitizer)
    {
    }

    public function toSafeHtml(string $markdown): string
    {
        $contacts = new InlineContactMasker();
        $environment = ContentMarkdownEnvironment::create();
        $document = new MarkdownParser($environment)->parse(InlineContactMasker::neutralize($markdown));

        return $contacts->render($this->sanitizer->sanitize($contacts->maskHtml(new HtmlRenderer($environment)->renderDocument($document)->getContent())));
    }
}
