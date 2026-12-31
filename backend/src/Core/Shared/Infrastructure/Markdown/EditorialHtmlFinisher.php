<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure\Markdown;

use Symfony\Component\DependencyInjection\Attribute\AsDecorator;
use Symfony\Component\DependencyInjection\Attribute\AutowireDecorated;
use Symfony\Component\HtmlSanitizer\HtmlSanitizerInterface;
use Symfony\Component\HtmlSanitizer\Parser\NativeParser;

/** Check task list ancestry and opening bold text on the sanitized editorial DOM. */
#[AsDecorator('html_sanitizer.sanitizer.content')]
#[AsDecorator('html_sanitizer.sanitizer.blog')]
final readonly class EditorialHtmlFinisher implements HtmlSanitizerInterface
{
    public function __construct(#[AutowireDecorated] private HtmlSanitizerInterface $sanitizer)
    {
    }

    public function sanitize(string $input): string
    {
        return $this->finishEditorialHtml($this->sanitizer->sanitize($input));
    }

    public function sanitizeFor(string $element, string $input): string
    {
        return $this->finishEditorialHtml($this->sanitizer->sanitizeFor($element, $input), $element);
    }

    private function finishEditorialHtml(string $html, string $context = 'body'): string
    {
        if (!str_contains($html, '<input') && !str_contains($html, '<strong')) {
            return $html;
        }
        $body = new NativeParser()->parse($html, $context);

        if (!$body instanceof \Dom\Element) {
            return '';
        }

        foreach ($body->querySelectorAll('input') as $input) {
            $item = $input->parentElement;

            if ('p' === $item?->localName) {
                $item = $item->parentElement;
            }

            if ('checkbox' !== $input->getAttribute('type') || 'li' !== $item?->localName || 'task-list-item' !== $item->getAttribute('class') || !\in_array($item->parentElement?->localName, ['ul', 'ol'], true)) {
                $input->remove();
            }
        }

        // The attribute sanitizer strips author-supplied markers before we inspect the final nodes.
        foreach ($body->querySelectorAll('p') as $paragraph) {
            foreach ($paragraph->childNodes as $node) {
                if ($node instanceof \Dom\Comment || ($node instanceof \Dom\Text && 1 === preg_match('/^\s*$/u', $node->data)) || ($node instanceof \Dom\Element && 'br' === $node->localName)) {
                    continue;
                }

                if ($node instanceof \Dom\Element && 'strong' === $node->localName && 1 === preg_match('/\S/u', $node->textContent ?? '')) {
                    $paragraph->classList->add('bx-content-lead');
                }

                break;
            }
        }

        return $body->innerHTML;
    }
}
