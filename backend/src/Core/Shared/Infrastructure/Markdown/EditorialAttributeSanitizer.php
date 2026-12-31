<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure\Markdown;

use App\Core\Shared\Domain\ContentContacts;
use Symfony\Component\HtmlSanitizer\HtmlSanitizerConfig;
use Symfony\Component\HtmlSanitizer\Visitor\AttributeSanitizer\AttributeSanitizerInterface;

/** Value restrictions shared by both public editorial allowlists (R-95-71). */
final class EditorialAttributeSanitizer implements AttributeSanitizerInterface
{
    public function getSupportedElements(): ?array
    {
        return null;
    }

    public function getSupportedAttributes(): ?array
    {
        return null;
    }

    public function sanitizeAttribute(string $element, string $attribute, string $value, HtmlSanitizerConfig $config): ?string
    {
        // Only the generated scheme selector is part of the responsive blog-media contract.
        if ('media' === $attribute) {
            return 'source' === $element && '(prefers-color-scheme: dark)' === $value ? $value : null;
        }

        if ('input' === $element) {
            return match ($attribute) {
                'type'                => 'checkbox' === strtolower($value) ? 'checkbox' : null,
                'checked', 'disabled' => '',
                default               => null,
            };
        }

        if ('class' === $attribute && \in_array($element, ['li', 'ul'], true)) {
            return $value === ('li' === $element ? 'task-list-item' : 'contains-task-list') ? $value : null;
        }

        if (\in_array($attribute, ['alt', 'title'], true) || str_starts_with($attribute, 'aria-')) {
            return ContentContacts::omit($value) === $value ? $value : null;
        }

        if ('id' === $attribute) {
            // No rewriting: authors and fragment links use this separate namespace explicitly.
            return 1 === preg_match('/\Abx-content-[a-z0-9_-]+\z/', $value) ? $value : null;
        }

        if ('class' === $attribute && 'a' !== $element) {
            // Reserve application classes (including every case of bx-contact) and all utility classes.
            // Editorial extensions have their own namespace; media classes are the documented rich-text API.
            $classes = preg_split('/\s+/', trim($value));

            return implode(' ', array_filter(false === $classes ? [] : $classes, static fn (string $class): bool => ('ol' === $element && 'bx-content-steps' === $class) || 1 === preg_match('/\A(?:content-[a-z0-9_-]{1,64}|bx-post-(?:image(?:-(?:full|left|right|lightbox))?|gallery(?:-lightbox)?))\z/', $class)));
        }

        if (\in_array($attribute, ['src', 'cite'], true)) {
            return LinkAttributeSanitizer::safeUrl($value) ? $value : null;
        }

        if ('srcset' === $attribute) {
            $candidates = explode(',', $value);

            if (\strlen($value) > 16384 || \count($candidates) > 32) {
                return null;
            }

            foreach ($candidates as $candidate) {
                if (1 !== preg_match('/\A(\S+)(?:\s+(?:[1-9]\d{0,4}w|(?:[1-9]\d*(?:\.\d+)?|0?\.\d+)x))?\z/', trim($candidate), $parts) || !LinkAttributeSanitizer::safeUrl($parts[1])) {
                    return null;
                }
            }
        }

        return $value;
    }
}
