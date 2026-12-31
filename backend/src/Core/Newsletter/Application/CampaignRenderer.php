<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Application;

use App\Core\Media\Application\MediaReferences;
use App\Core\Shared\Application\MailMarkdownRenderer;

/**
 * Campaign Markdown to the two parts of a mail (R-30-31): sanitized HTML by the `mail` profile and a generated plaintext
 * alternative. Recipient link placeholders become fixed sentinel links before rendering (so the link
 * allowlist of R-95-70 keeps working) and the recipient's own link afterwards. Site paths become absolute `https` links,
 * because a mail has no site to be relative to.
 */
final readonly class CampaignRenderer
{
    public const string SENTINEL = 'https://unsubscribe.invalid/link';

    public const string PREFERENCES_SENTINEL = 'https://preferences.invalid/link';

    /** The widest a mail image is shown: most mail clients render about 600 pixels. */
    private const int IMAGE_WIDTH = 600;

    public function __construct(private MailMarkdownRenderer $markdown, private string $publicBaseUrl, private MediaReferences $media)
    {
    }

    /** @return array{html: string, text: string} with the sentinel where the recipient's own unsubscribe link belongs */
    public function render(string $markdown, string $locale = ''): array
    {
        $prepared = $this->prepare($markdown, $locale);

        // Existing delivery/preview callers keep name tokens literal until recipient wiring is activated.
        return ['html' => $prepared['placeholders']->html($prepared['html'], null, false), 'text' => $prepared['placeholders']->text($prepared['text'], null, false)];
    }

    /**
     * The library media a body links, for {@see mediaState()}.
     *
     * @return list<string>
     */
    public function linkedMedia(string $markdown): array
    {
        $links = CampaignImages::read($markdown, $this->markdown);

        return array_values(array_unique([...array_column($links['images'], 'id'), ...$links['documents']]));
    }

    /**
     * What the public lookups would answer about these media right now, as one value: a kept rendering is good only as
     * long as it stays the same.
     *
     * @param list<string> $ids
     */
    public function mediaState(array $ids): string
    {
        return [] === $ids ? '' : $this->media->publicState($ids);
    }

    /** @return array{html: string, text: string, placeholders: CampaignNamePlaceholder} recipient-independent cache data */
    public function prepare(string $markdown, string $locale = ''): array
    {
        $placeholders = new CampaignNamePlaceholder();
        // The links are read from the text as written; only then are placeholders replaced by their longer markers.
        $links = CampaignImages::read($markdown, $this->markdown);
        $prepare = fn (string $text): string => (string) preg_replace(['/\{\{\s*unsubscribeUrl\s*\}\}/', '/\{\{\s*preferencesUrl\s*\}\}/'], [self::SENTINEL, self::PREFERENCES_SENTINEL], $placeholders->protect($text));
        // Images from the media library only (R-30-31): the reference becomes an inert token before the sanitizer, which removes
        // every image, and the tag is built afterwards from the released rendition, never from author text.
        // A target that is not public gets an address of its own, whose link is taken out of the finished HTML.
        $gone = 'https://' . $links['nonce'] . '.invalid/link';
        $public = [] === $links['documents'] ? [] : $this->media->publicDocuments($links['documents']);
        $source = $prepare(strtr($links['source'], $this->documents($links['links'], $public, $gone)));
        $images = array_map(static fn (array $image): array => ['alt' => $prepare($image['alt']), 'id' => $image['id']], $links['images']);
        $nonce = $links['nonce'];
        $html = (string) preg_replace('~<a [^>]*?href="' . preg_quote($gone, '~') . '"[^>]*>(.*?)</a>~s', '$1', $this->markdown->toSafeHtml($source, $public));
        $base = rtrim($this->publicBaseUrl, '/');
        $html = (string) preg_replace('~href="/(?!/)~', 'href="' . $base . '/', $html);
        $html = $this->images($html, $images, $locale, $base, $nonce);
        $html = $placeholders->withoutNameAttributes($html);

        return ['html' => $html, 'text' => $this->text($html), 'placeholders' => $placeholders];
    }

    /**
     * @param array{html: string, text: string, placeholders?: CampaignNamePlaceholder} $rendered
     *
     * @return array{html: string, text: string}
     */
    public function personalise(array $rendered, string $unsubscribeUrl, string $preferencesUrl = '', ?string $name = null, bool $substitute = true): array
    {
        // Only the shape is checked here (the builder demands `https` for the headers of a real mail); the link is ours, never author text.
        if (1 !== preg_match('/^https?:\/\/[^\s<>"\'\\\\\x00-\x1F\x7F]+$/D', $unsubscribeUrl)) {
            throw new \InvalidArgumentException('A newsletter mail needs an unsubscribe link.');
        }

        // A mail without a preference link (a preview that names none) points the placeholder at the unsubscribe link, never at a dead address.
        $preferencesUrl = 1 === preg_match('/^https?:\/\/[^\s<>"\'\\\\\x00-\x1F\x7F]+$/D', $preferencesUrl) ? $preferencesUrl : $unsubscribeUrl;

        $html = strtr($rendered['html'], [self::SENTINEL => htmlspecialchars($unsubscribeUrl, \ENT_QUOTES|\ENT_SUBSTITUTE, 'UTF-8'), self::PREFERENCES_SENTINEL => htmlspecialchars($preferencesUrl, \ENT_QUOTES|\ENT_SUBSTITUTE, 'UTF-8')]);
        $text = strtr($rendered['text'], [self::SENTINEL => $unsubscribeUrl, self::PREFERENCES_SENTINEL => $preferencesUrl]);

        return isset($rendered['placeholders'])
            ? ['html' => $rendered['placeholders']->html($html, $name, $substitute), 'text' => $rendered['placeholders']->text($text, $name, $substitute)]
            : ['html' => $html, 'text' => $text];
    }

    /**
     * A link to a document of the library, `[label](media:<id>)` (#2598), becomes a link to its public address, which
     * is a site path and is made absolute with the others, with the place in the document behind it. A document that is
     * not public keeps its words and loses the link; saving and sending refuse such a text, so this is the answer for a
     * preview and for a document withdrawn between the check and the rendering.
     *
     * @param array<string, array{id: string, place: string}> $links
     * @param array<string,string>                            $public
     *
     * @return array<string, string> the target to write for each token of the source
     */
    private function documents(array $links, array $public, string $gone): array
    {
        return array_map(static fn (array $link): string => isset($public[$link['id']]) ? $public[$link['id']] . $link['place'] : $gone, $links);
    }

    /** @param list<array{alt: string, id: string}> $images */
    private function images(string $html, array $images, string $locale, string $base, string $nonce): string
    {
        $public = [] === $images ? [] : $this->media->publicImages(array_column($images, 'id'), $locale);
        $token = '/BXIMG' . $nonce . 'N(\d{1,4})BX/';

        // An image is only built in a text position; a token inside a tag (a link address written around an image) is dropped, so it cannot break the markup.
        $parts = (array) preg_split('/(<[^>]*>)/', $html, -1, \PREG_SPLIT_DELIM_CAPTURE);

        foreach ($parts as $i => $part) {
            $parts[$i] = str_starts_with((string) $part, '<') ? (string) preg_replace($token, '', (string) $part) : $this->image((string) $part, $token, $images, $public, $base);
        }

        return implode('', $parts);
    }

    /**
     * @param list<array{alt: string, id: string}>                                                                         $images
     * @param array<string, array{alt: string, variants: list<array{url: string, width: int, height: int, mime: string}>}> $public
     */
    private function image(string $text, string $token, array $images, array $public, string $base): string
    {
        return (string) preg_replace_callback($token, function (array $m) use ($images, $public, $base): string {
            $image = $images[(int) $m[1]] ?? null;
            $variants = null === $image ? [] : ($public[$image['id']]['variants'] ?? []);

            if (null === $image || [] === $variants) {
                return '';
            }
            // The smallest rendition that is wide enough for the layout, else the widest there is.
            usort($variants, static fn (array $a, array $b): int => $a['width'] <=> $b['width']);
            $wide = array_values(array_filter($variants, static fn (array $v): bool => $v['width'] >= self::IMAGE_WIDTH));
            $variant = $wide[0] ?? array_last($variants);
            $alt = '' !== trim($image['alt']) ? $image['alt'] : $public[$image['id']]['alt'];

            return \sprintf('<img src="%s" alt="%s" width="%d" style="max-width:100%%;height:auto;border:0">', htmlspecialchars($base . $variant['url'], \ENT_QUOTES|\ENT_SUBSTITUTE, 'UTF-8'), htmlspecialchars($alt, \ENT_QUOTES|\ENT_SUBSTITUTE, 'UTF-8'), min($variant['width'], self::IMAGE_WIDTH));
        }, $text);
    }

    private function text(string $html): string
    {
        // An image reads as its alternative text.
        $html = (string) preg_replace_callback('~<img [^>]*?alt="([^"]*)"[^>]*>~', static fn (array $m): string => '' === $m[1] ? '' : '[' . $m[1] . ']', $html);
        $text = (string) preg_replace_callback('~<a [^>]*?href="([^"]*)"[^>]*>(.*?)</a>~s', static function (array $m): string {
            $label = trim(html_entity_decode(strip_tags($m[2]), \ENT_QUOTES|\ENT_HTML5, 'UTF-8'));
            $url = html_entity_decode($m[1], \ENT_QUOTES|\ENT_HTML5, 'UTF-8');

            return $label === $url || '' === $label ? $url : $label . ' (' . $url . ')';
        }, $html);
        $text = (string) preg_replace(['~<br\s*/?>~', '~</(?:p|h[1-6]|ul|ol|table|blockquote|pre|hr)>~', '~<hr\s*/?>~', '~</(?:li|tr)>~', '~<li>~', '~</t[dh]>~'], ["\n", "\n\n", "\n\n", "\n", '- ', ' | '], $text);
        $text = html_entity_decode(strip_tags($text), \ENT_QUOTES|\ENT_HTML5, 'UTF-8');

        return trim((string) preg_replace("/\n{3,}/", "\n\n", (string) preg_replace('/[ \t]+\n/', "\n", $text)));
    }
}
