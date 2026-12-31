<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Application;

/** Render-local markers protect literal braces from Markdown; names are filled only in text positions. */
final class CampaignNamePlaceholder
{
    /** @var array<string, array{prefix: string, token: string}> */
    private array $tokens = [];

    public function protect(string $source, bool $body = true): string
    {
        do {
            $nonce = 'B' . bin2hex(random_bytes(6)) . 'N';
        } while (str_contains($source, $nonce));
        // Pair braces without evaluating their contents, including nested braces in literal fallbacks.
        preg_match_all('/([\p{Zs}\t]*)\{\{|\}\}/u', $source, $braces, \PREG_OFFSET_CAPTURE);
        $depth = 0;
        $start = 0;
        $offset = 0;
        $protected = '';

        foreach ($braces[0] as [$brace, $position]) {
            if (str_ends_with($brace, '{{')) {
                if (0 === $depth++) {
                    $start = $position;
                }
            } elseif ($depth > 0 && 0 === --$depth) {
                $literal = substr($source, $start, $position + 2 - $start);
                // Unicode horizontal space belongs to the removable prefix too.
                $token = (string) preg_replace('/^[\p{Zs}\t]*/u', '', $literal);
                $prefix = substr($literal, 0, \strlen($literal) - \strlen($token));

                if ($body && 1 === preg_match('/^\{\{\s*(?:unsubscribeUrl|preferencesUrl)\s*\}\}$/D', $token)) {
                    continue;
                }
                // A 100,000-byte body holds at most 25,000 four-byte tokens. At 18 bytes per marker,
                // even that dense body stays below the sanitizer's 500,000-byte input limit.
                $marker = $nonce . base_convert((string) \count($this->tokens), 10, 36) . 'X';
                $this->tokens[$marker] = ['prefix' => $prefix, 'token' => $token];
                // Markdown must see heading/list separators and indentation before substitution.
                $protected .= substr($source, $offset, $start - $offset) . $prefix . $marker;
                $offset = $position + 2;
            }
        }

        return $protected . substr($source, $offset);
    }

    public function html(string $html, ?string $name, bool $substitute = true): string
    {
        return $this->replace($this->withoutNameAttributes($html), $name, $substitute, true);
    }

    public function withoutNameAttributes(string $html): string
    {
        $parts = preg_split('/(<[^>]*>)/', $html, -1, \PREG_SPLIT_DELIM_CAPTURE);
        $parts = false === $parts ? [] : $parts;
        $names = array_fill_keys(array_keys(array_filter($this->tokens, static fn (array $data): bool => '{{name}}' === $data['token'] || str_starts_with($data['token'], '{{name|'))), '');

        foreach ($parts as &$part) {
            // A name token in a URL, title or image alt is dropped, never filled with personal data.
            $part = str_starts_with($part, '<') ? strtr($part, $names) : $part;
        }

        return implode('', $parts);
    }

    public function text(string $text, ?string $name, bool $substitute = true): string
    {
        return $this->replace($text, $name, $substitute, false);
    }

    public static function subject(string $subject, ?string $name): string
    {
        $placeholders = new self();

        return $placeholders->replace($placeholders->protect($subject, false), $name, true, false, true);
    }

    private function replace(string $text, ?string $name, bool $substitute, bool $html, bool $header = false): string
    {
        $replacements = [];

        foreach ($this->tokens as $marker => ['prefix' => $prefix, 'token' => $token]) {
            $value = $token;

            if ($substitute && ('{{name}}' === $token || str_starts_with($token, '{{name|'))) {
                $value = null !== $name && '' !== $name ? $name : ('{{name}}' === $token ? '' : substr($token, 7, -2));

                if ($header) {
                    // Match CampaignContent::hasControl only on inserted data; preserve the authored subject.
                    $value = (string) preg_replace('/[\x00-\x1F\x7F\x{2028}\x{2029}]/u', '', $value);
                }
            }

            if ('' === $value && '' !== $prefix) {
                // Structural whitespace may already have been consumed by Markdown. Remove only
                // the prefix still present in the rendered text, never cross a tag boundary.
                $replacements[($html ? htmlspecialchars($prefix, \ENT_QUOTES|\ENT_SUBSTITUTE, 'UTF-8') : $prefix) . $marker] = '';
            }
            $replacements[$marker] = $html ? htmlspecialchars($value, \ENT_QUOTES|\ENT_SUBSTITUTE, 'UTF-8') : $value;
        }

        // strtr never revisits inserted data, even if it contains another token or a link sentinel.
        return strtr($text, $replacements);
    }
}
