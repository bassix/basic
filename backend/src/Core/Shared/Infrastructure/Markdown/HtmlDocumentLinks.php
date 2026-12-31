<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure\Markdown;

use App\Core\Shared\Domain\MediaLink;
use League\CommonMark\Extension\CommonMark\Node\Block\HtmlBlock;
use League\CommonMark\Extension\CommonMark\Node\Inline\HtmlInline;
use League\CommonMark\Extension\CommonMark\Node\Inline\Link;
use League\CommonMark\Node\Block\Document;
use League\CommonMark\Node\Block\Paragraph;
use League\CommonMark\Node\Inline\Text;
use League\CommonMark\Util\UrlEncoder;
use Symfony\Component\HtmlSanitizer\Parser\NativeParser;

/** CommonMark splits inline tags but keeps a whole HTML list together. Read only HTML nodes, never code. */
final class HtmlDocumentLinks
{
    /** @return list<string> Includes the loader's temporary words. */
    public static function targets(Document $document): array
    {
        $targets = [];

        foreach (self::bodies($document) as [, $body]) {
            foreach ($body->querySelectorAll('a[href]') as $anchor) {
                $targets[] = UrlEncoder::unescapeAndEncode((string) $anchor->getAttribute('href'));
            }
        }

        return $targets;
    }

    /** @return array{ids:list<string>,unread:bool} */
    public static function read(Document $document, string $source, ?int $labelLimit = null): array
    {
        $ids = [];
        $unread = false;

        foreach (self::bodies($document) as [$node, $body]) {
            foreach ($body->querySelectorAll('a[href]') as $anchor) {
                $target = (string) $anchor->getAttribute('href');

                if (0 !== stripos($target, 'media:')) {
                    continue;
                }
                $id = MediaLink::parse(UrlEncoder::unescapeAndEncode($target))['id'] ?? null;

                if (null === $id || !MediaLink::standsIn($source, $id)) {
                    $unread = true;

                    continue;
                }
                $ids[] = $id;

                if (null !== $labelLimit) {
                    $length = $node instanceof HtmlInline ? self::inlineLength($node) : mb_strlen($anchor->textContent ?? '');
                    $unread = $unread || null === $length || $length > $labelLimit;
                }
            }
        }

        return ['ids' => $ids, 'unread' => $unread];
    }

    /** @param array<string,string> $addresses */
    public static function resolve(Document $document, array $addresses, bool $mail = false): void
    {
        foreach (iterator_to_array(self::bodies($document)) as [$node, $body]) {
            $links = [];
            $changed = false;

            foreach ($body->querySelectorAll('a[href]') as $anchor) {
                $target = (string) $anchor->getAttribute('href');

                if (0 !== stripos($target, 'media:')) {
                    continue;
                }
                $link = MediaLink::parse(UrlEncoder::unescapeAndEncode($target));
                $url = null !== $link && isset($addresses[$link['id']]) ? $addresses[$link['id']] . $link['place'] : null;

                if ($node instanceof HtmlInline) {
                    if (null !== $url && !$mail) {
                        $anchor->setAttribute('href', $url);
                        $node->setLiteral(substr($anchor->outerHTML, 0, -4));
                    } else {
                        self::inline($node, $url);
                    }

                    continue 2;
                }
                $changed = true;

                if (null === $url) {
                    $anchor->replaceWith(...iterator_to_array($anchor->childNodes));
                } elseif ($mail) {
                    $token = 'bxraw' . bin2hex(random_bytes(16)) . 'x';
                    $links[$token] = new Link($url, $anchor->textContent);
                    $anchor->replaceWith($token);
                } else {
                    $anchor->setAttribute('href', $url);
                }
            }

            if ($changed && $node instanceof HtmlBlock) {
                if ($mail) {
                    // Mail strips HTML. Keep only the words and links built from the public map.
                    foreach ($body->querySelectorAll('script,style,template') as $hidden) {
                        $hidden->remove();
                    }
                    $paragraph = new Paragraph();

                    $parts = preg_split('/(bxraw[a-f0-9]{32}x)/', $body->textContent ?? '', -1, \PREG_SPLIT_DELIM_CAPTURE);

                    foreach (false === $parts ? [] : $parts as $part) {
                        $paragraph->appendChild($links[$part] ?? new Text($part));
                    }
                    $node->replaceWith($paragraph);
                } else {
                    $node->setLiteral($body->innerHTML);
                }
            }
        }
    }

    private static function inlineLength(HtmlInline $open): ?int
    {
        $length = 0;

        for ($next = $open->next(); $next instanceof \League\CommonMark\Node\Node; $next = $next->next()) {
            if ($next instanceof HtmlInline && 1 === preg_match('~^</?a(?:\s|>)~i', $next->getLiteral())) {
                return str_starts_with($next->getLiteral(), '</') ? $length : null;
            }

            foreach ($next->iterator() as $part) {
                if ($part instanceof \League\CommonMark\Node\StringContainerInterface && !$part instanceof HtmlInline) {
                    $length += mb_strlen($part->getLiteral());
                }
            }
        }

        return null;
    }

    /** @return \Generator<int,array{HtmlInline|HtmlBlock,\Dom\Element}> */
    private static function bodies(Document $document): \Generator
    {
        foreach ($document->iterator() as $node) {
            if (($node instanceof HtmlInline || $node instanceof HtmlBlock) && false !== stripos($node->getLiteral(), '<a')) {
                $body = new NativeParser()->parse($node->getLiteral());

                if ($body instanceof \Dom\Element) {
                    yield [$node, $body];
                }
            }
        }
    }

    private static function inline(HtmlInline $open, ?string $url): void
    {
        $end = $open->next();

        while ($end instanceof \League\CommonMark\Node\Node && (!$end instanceof HtmlInline || 1 !== preg_match('~^</a\s*>$~i', $end->getLiteral()))) {
            if ($end instanceof HtmlInline && 1 === preg_match('~^<a(?:\s|>)~i', $end->getLiteral())) {
                $open->detach();

                return;
            }
            $end = $end->next();
        }

        if ($end instanceof HtmlInline && null !== $url) {
            $link = new Link($url);
            $open->insertBefore($link);

            while (($child = $open->next()) instanceof \League\CommonMark\Node\Node && $child !== $end) {
                $link->appendChild($child);
            }
        }
        $end?->detach();
        $open->detach();
    }
}
