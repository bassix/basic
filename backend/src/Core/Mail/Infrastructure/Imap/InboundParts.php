<?php

declare(strict_types=1);

namespace App\Core\Mail\Infrastructure\Imap;

/** One bounded BODYSTRUCTURE traversal. Attachment bodies are never requested. */
final class InboundParts
{
    /** @var list<array{name:string,bytes:int,part:string,type:string,encoding:int}> */
    private array $files = [];
    private int $total = 0;
    private int $remaining = 100;
    private int $budget = 262144;
    private string $html = '';
    private bool $partial = false;

    /** @param \Closure(string):(string|false) $fetch */
    public function __construct(private readonly int $size, private readonly \Closure $fetch, private readonly bool $includeHtml = false)
    {
    }

    /** @return array{string,list<array{name:string,bytes:int,part:string,type:string,encoding:int}>,int,string,string} */
    public function read(object $structure): array
    {
        $text = trim($this->visit($structure, '', 0));
        $state = $this->partial && '' === $text ? 'unreadable' : ($this->partial || \strlen($text) > 65535 ? 'shortened' : 'complete');

        return [mb_strcut($text, 0, 65535, 'UTF-8'), $this->files, $this->total, $state, $this->html];
    }

    public static function utf8(string $value, string $charset): string
    {
        if (\in_array(strtolower($charset), ['utf8', 'utf-8'], true) && !mb_check_encoding($value, 'UTF-8')) {
            // Preserve valid sequences in a mixed message and repair isolated legacy bytes.
            return preg_replace_callback(
                '~[\xc2-\xdf][\x80-\xbf]|[\xe0-\xef][\x80-\xbf]{2}|[\xf0-\xf4][\x80-\xbf]{3}|[\x80-\xff]~',
                static fn (array $bytes): string => mb_check_encoding($bytes[0], 'UTF-8') ? $bytes[0] : mb_convert_encoding($bytes[0], 'UTF-8', 'Windows-1252'),
                $value
            ) ?? mb_scrub($value, 'UTF-8');
        }

        if (1 === preg_match('/^[a-z0-9._-]{1,48}$/iD', $charset)) {
            $charset = 'iso-8859-1' === strtolower($charset) ? 'Windows-1252' : $charset;
            $converted = @iconv($charset, 'UTF-8', $value);

            if (false !== $converted) {
                return $converted;
            }
        }

        if (mb_check_encoding($value, 'UTF-8')) {
            return $value;
        }

        return mb_convert_encoding($value, 'UTF-8', 'Windows-1252');
    }

    /** @param array<string,string> $parameters */
    public static function filename(array $parameters): ?string
    {
        foreach (['filename', 'name'] as $key) {
            $pieces = [];
            $charset = '';

            foreach ($parameters as $name => $value) {
                if (1 !== preg_match('/^' . $key . '(?:\*(\d+))?(\*)?$/D', $name, $match)) {
                    continue;
                }

                if (isset($match[2])) {
                    if (1 === preg_match("/^([^']*)'[^']*'(.*)$/s", $value, $fields)) {
                        [, $charset, $value] = $fields;
                    }
                    $value = rawurldecode($value);
                }
                $pieces[(int) ($match[1] ?? 0)] = $value;
            }

            if ([] !== $pieces) {
                ksort($pieces);
                $value = self::utf8(substr(implode('', $pieces), 0, 1024), $charset);

                if (str_contains($value, '=?')) {
                    $decoded = @iconv_mime_decode($value, ICONV_MIME_DECODE_CONTINUE_ON_ERROR, 'UTF-8');
                    $value = false === $decoded ? $value : $decoded;
                }

                return mb_substr(trim(preg_replace('~[\p{C}\p{Z}<>/\\\\:]+~u', ' ', $value) ?? ''), 0, 120);
            }
        }

        return null;
    }

    private function visit(object $part, string $number, int $depth, bool $alternativeUsed = false): string
    {
        if ($depth > 8 || --$this->remaining < 0) {
            $this->partial = true;

            return '';
        }
        $type = (int) ($part->type ?? -1);
        $subtype = strtolower($part->subtype ?? '');
        $parameters = [];

        foreach ([$part->parameters ?? [], $part->dparameters ?? []] as $group) {
            foreach (\is_array($group) ? $group : [] as $parameter) {
                if (\is_string($parameter->value ?? null)) {
                    $parameters[strtolower($parameter->attribute ?? '')] = substr($parameter->value, 0, 1024);
                }
            }
        }
        $filename = self::filename($parameters);
        $children = \is_array($part->parts ?? null) ? $part->parts : [];
        $bytes = max(0, (int) ($part->bytes ?? 0));

        if ('attachment' === strtolower($part->disposition ?? '') || null !== $filename || 2 === $type || ([] === $children && (0 !== $type || !\in_array($subtype, ['plain', 'html'], true)))) {
            if (++$this->total <= 20) {
                $encoding = (int) ($part->encoding ?? 0);
                $media = ['text', 'multipart', 'message', 'application', 'audio', 'image', 'video', 'model'][$type] ?? 'application';
                $this->files[] = [
                    'name'     => $filename ?? '',
                    'bytes'    => 3 === $encoding ? (int) round($bytes * 0.75 * 76 / 78) : $bytes,
                    'part'     => '' === $number ? '1' : $number,
                    'type'     => $media . '/' . (1 === preg_match('~^[a-z0-9.+_-]{1,80}$~D', $subtype) ? $subtype : 'octet-stream'),
                    'encoding' => $encoding,
                ];
            }

            return '';
        }

        if ([] !== $children) {
            $texts = [];
            $alternative = 'alternative' === $subtype;

            foreach ($children as $index => $child) {
                if ($this->remaining <= 0) {
                    $this->partial = true;

                    break;
                }
                // Visit unused alternatives for file metadata, even in nested related groups.
                $chosen = $alternativeUsed || ($alternative && [] !== $texts);
                $section = ('' === $number ? '' : $number . '.') . ($index + 1);
                $value = trim($this->visit($child, $section, $depth + 1, $chosen));

                if (!$chosen && '' !== $value) {
                    $texts[] = $value;
                }
            }

            return implode("\n", $texts);
        }

        if ($alternativeUsed && (!$this->includeHtml || 'html' !== $subtype)) {
            return '';
        }
        $length = $part->bytes ?? $this->size;

        if ($length > $this->budget || $length < 0) {
            $this->partial = true;

            return '';
        }

        if (0 === $length) {
            return '';
        }
        $raw = ($this->fetch)($number);

        if (false === $raw || '' === $raw || ($this->budget -= \strlen($raw)) < 0) {
            $this->partial = true;

            return '';
        }
        $decoded = match ($part->encoding ?? 0) {
            0, 1, 2 => $raw,
            3       => base64_decode($raw, true),
            4       => quoted_printable_decode($raw),
            default => false,
        };

        if (false === $decoded) {
            $this->partial = true;

            if (3 !== ($part->encoding ?? 0) || 1 !== preg_match('~^([a-z0-9+/\r\n]+?={1,2}|[a-z0-9+/\r\n]+?(?=\r?\n(?:\r?\n|--)))~i', $raw, $matches)) {
                return '';
            }
            $prefix = base64_decode($matches[1], true);
            $decoded = false === $prefix ? '' : $prefix;
        }
        $text = self::utf8($decoded, $parameters['charset'] ?? '');

        if ('html' === $subtype) {
            $this->html .= $text;
            $text = $this->plainText($text);
        }

        return preg_replace('/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\x{061c}\x{200e}\x{200f}\x{202a}-\x{202e}\x{2066}-\x{2069}]/u', '', $text) ?? '';
    }

    private function plainText(string $html): string
    {
        $offset = 0;
        $output = '';
        $hidden = null;
        $inHead = false;

        // Each token consumes its own tag only, even when a closing tag is missing.
        while (1 === preg_match('~<(/?)([a-z][a-z0-9]*)\b[^<>]*>~i', $html, $tag, PREG_OFFSET_CAPTURE, $offset)) {
            if (null === $hidden && !$inHead) {
                $output .= substr($html, $offset, $tag[0][1] - $offset);
            }
            $offset = $tag[0][1] + \strlen($tag[0][0]);
            $name = strtolower($tag[2][0]);
            $closing = '/' === $tag[1][0];

            if (null !== $hidden) {
                if ($closing && $name === $hidden) {
                    $hidden = null;
                }
            } elseif ('head' === $name) {
                $inHead = !$closing;
            } elseif ('body' === $name && !$closing) {
                $inHead = false;
            } elseif (!$closing && \in_array($name, ['style', 'script'], true)) {
                $hidden = $name;
            } elseif (\in_array($name, ['br', 'p', 'div', 'li', 'tr'], true)) {
                $output .= "\n";
            } elseif ($closing && \in_array($name, ['td', 'th'], true)) {
                $output .= ' ';
            }
        }

        return html_entity_decode(strip_tags($output . (null === $hidden && !$inHead ? substr($html, $offset) : '')), ENT_QUOTES|ENT_HTML5, 'UTF-8');
    }
}
