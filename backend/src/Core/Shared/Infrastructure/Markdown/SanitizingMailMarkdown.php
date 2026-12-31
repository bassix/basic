<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure\Markdown;

use App\Core\Shared\Application\MailMarkdownRenderer;
use League\CommonMark\Environment\Environment;
use League\CommonMark\Extension\CommonMark\CommonMarkCoreExtension;
use League\CommonMark\Extension\CommonMark\Node\Inline\Image;
use League\CommonMark\Extension\CommonMark\Node\Inline\Link;
use League\CommonMark\Extension\Table\TableExtension;
use League\CommonMark\MarkdownConverter;
use League\CommonMark\Parser\MarkdownParser;
use League\CommonMark\Renderer\HtmlRenderer;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\HtmlSanitizer\HtmlSanitizerInterface;

/**
 * The `mail` profile (R-30-31): CommonMark with tables, raw HTML stripped, then the allowlist of the content profile
 * (links only `https://` or a site path, R-95-70). No button extension, no images, no classes, no remote CSS.
 */
final readonly class SanitizingMailMarkdown implements MailMarkdownRenderer
{
    private MarkdownConverter $converter;

    public function __construct(#[Autowire(service: 'html_sanitizer.sanitizer.mail')] private HtmlSanitizerInterface $sanitizer)
    {
        $environment = new Environment(['html_input' => 'strip', 'allow_unsafe_links' => false, 'max_nesting_level' => 25]);
        $environment->addExtension(new CommonMarkCoreExtension());
        $environment->addExtension(new TableExtension());
        $this->converter = new MarkdownConverter($environment);
    }

    public function htmlDocuments(string $markdown, int $labelLimit): array
    {
        if (false === stripos($markdown, '<a')) {
            return ['ids' => [], 'unread' => false];
        }

        return HtmlDocumentLinks::read(new MarkdownParser($this->converter->getEnvironment())->parse($markdown), $markdown, $labelLimit);
    }

    public function toSafeHtml(string $markdown, ?array $documents = null): string
    {
        if (null !== $documents && false !== stripos($markdown, '<a')) {
            $environment = $this->converter->getEnvironment();
            $document = new MarkdownParser($environment)->parse($markdown);
            HtmlDocumentLinks::resolve($document, $documents, true);

            return $this->sanitizer->sanitize(new HtmlRenderer($environment)->renderDocument($document)->getContent());
        }

        return $this->sanitizer->sanitize($this->converter->convert($markdown)->getContent());
    }

    public function targets(string $markdown): array
    {
        $targets = [];

        foreach (new MarkdownParser($this->converter->getEnvironment())->parse($markdown)->iterator() as $node) {
            if ($node instanceof Link || $node instanceof Image) {
                $targets[] = $node->getUrl();
            }
        }

        return $targets;
    }
}
