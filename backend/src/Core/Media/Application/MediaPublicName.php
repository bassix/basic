<?php

declare(strict_types=1);

namespace App\Core\Media\Application;

use App\Core\Media\Domain\MediaAddress;
use App\Core\Shared\Application\SiteLanguages;
use App\Core\Shared\Domain\ContentContacts;
use Symfony\Component\String\Slugger\AsciiSlugger;

/**
 * The speaking name in a public media address (#2596). A release sets it for a medium that has none, with the name
 * its request carries; afterwards only an editor changes it, so a corrected title or another default language never
 * moves an address.
 *
 * The rule makes a proposal, and a person sees it before it is public: at the release, in the field of the detail
 * view, in the confirmation of a bulk action, in the publish dialog. The screen sends the name it showed. Nothing is
 * named unseen: a release whose request holds no name names nothing, a schedule keeps the names its author was shown,
 * and the upgrade names nothing.
 *
 * An image takes the title if an editor wrote it, else the alt text, else the key. A document takes its title, else
 * its key. An alt text that only repeats the uploaded file name ranks behind every written text. The default language is
 * asked first, through title and alt text, then the other languages the site offers. A text in a language that is
 * switched off is never used: the public API does not know it. What the website masks in a text, an e-mail address or
 * a telephone number (R-95-05a), is never part of a name.
 */
final class MediaPublicName
{
    /** The length of a name; the column `media_asset.public_name` and the routes hold as much. */
    public const int MAX = MediaAddress::NAME_MAX;

    /**
     * What the public routes accept as a name. Every name the rule makes and every stored name fits it; anything else
     * was never an address and stays a 404.
     */
    public const string ROUTE = '[a-z0-9][a-z0-9-]{0,' . (self::MAX - 1) . '}';

    /** A file ending somebody typed into a title. The address adds its own, so `price list.pdf` must not end in `-pdf.pdf`. */
    private const string ENDING = '/\.(?:tar\.gz|tgz|pdf|zip|jpe?g|png|webp)$/iD';

    /**
     * The name from the texts of a medium as they are: what the library and the publish dialog propose to an editor
     * before a release. No release changes a text (#2598), so there is one rule and no second look.
     *
     * @param array<array-key, mixed> $title
     * @param array<array-key, mixed> $alt
     */
    public static function suggest(string $kind, array $title, array $alt, ?string $key, ?string $filename, ?string $locale, SiteLanguages $languages = new SiteLanguages()): string
    {
        $order = self::order($locale, $languages->enabled());
        $titles = self::texts($title, $order);
        $alts = 'image' === $kind ? self::texts($alt, $order) : [];
        $fromFile = self::fileNames($filename);
        $repeats = static fn (string $text): bool => [] !== array_intersect([self::from($text), self::from($text, true)], $fromFile);
        $written = [];
        $repeated = [];

        foreach ($order as $language) {
            $title = $titles[$language] ?? '';
            $alt = $alts[$language] ?? '';

            if ('document' === $kind) {
                // The title of a document is shown with its link, also the untouched one: the language decides alone.
                // The untouched one is named by the stem, so `prices.tar.gz` is "prices".
                $written[] = [$repeats($title) ? self::stem($filename) : $title, $language];

                continue;
            }

            // The untouched title of an image is in no public answer, so it is never a name.
            if (!$repeats($title)) {
                $written[] = [$title, $language];
            }

            // An alt text that is the file name is public with the release, but nobody wrote it: every written text
            // comes first, in whatever language.
            if ($repeats($alt)) {
                $repeated[] = [$alt, $language];
            } else {
                $written[] = [$alt, $language];
            }
        }

        // A key has no language: it follows the German rule only on a German site.
        return self::first([...$written, ...$repeated, [$key ?? '', $locale]], $kind);
    }

    /**
     * The first text that leaves a name, else the plain name of the kind.
     *
     * @param list<array{string, ?string}> $candidates text and its language
     */
    public static function first(array $candidates, string $kind): string
    {
        $plain = 'document' === $kind ? MediaAddress::DOCUMENT : MediaAddress::IMAGE;

        foreach ($candidates as [$text, $language]) {
            if ('' !== ($name = self::from($text, 'de' === $language))) {
                // A name Windows cannot store gets the kind behind it: `con-document`.
                return MediaAddress::reserved($name) ? $name . '-' . $plain : $name;
            }
        }

        return $plain;
    }

    /**
     * Lower case letters, digits and single hyphens, at most 80 characters, cut at a word. A German text turns ä, ö, ü
     * and ß into ae, oe, ue and ss. Every other language loses the accent only (`pingüino` is `pinguino`, `reünie` is
     * `reunie`), because there the dots mark a vowel of its own. Other scripts are transliterated. An e-mail address
     * and a telephone number are left out by the function the website masks them with. Empty when nothing is left.
     */
    public static function from(string $text, bool $german = false): string
    {
        $text = ContentContacts::omit(mb_substr($text, 0, 500));
        $slug = self::slug((string) preg_replace(self::ENDING, '', trim($text)), $german);

        // The same look at the words of the name: `Tel.0211.7654321` hides its number from the first one, and a name
        // the rule proposes must pass the check a typed name gets ({@see self::holdsContact()}).
        for ($round = 0; $round < 3 && self::holdsContact($slug); ++$round) {
            $slug = self::slug(ContentContacts::omit(str_replace('-', ' ', $slug)), false);
        }

        return self::holdsContact($slug) ? '' : $slug;
    }

    /**
     * Whether a name holds what the website masks in a text (R-95-05a): asked with the same function,
     * `ContentContacts`, on the words of the name. A name somebody typed is refused with this reason; an e-mail address
     * no longer shows in a name (`jane-doe-example-com`), so the form refuses a typed `@` before it converts the text.
     */
    public static function holdsContact(string $name): bool
    {
        $words = str_replace('-', ' ', $name);

        return ContentContacts::omit($words) !== $words;
    }

    /**
     * Why a name somebody sent is not stored, or null: `invalid` for another form or a name Windows reserves,
     * `contact_data` for a name whose words the website would mask (R-95-05a). Asked wherever a name comes in: the field,
     * a release, the bulk actions and a publication.
     */
    public static function refusal(mixed $name): ?string
    {
        if (!\is_string($name) || !MediaAddress::validName($name)) {
            return 'invalid';
        }

        return self::holdsContact($name) ? 'contact_data' : null;
    }

    /**
     * The languages a name may come from: the default language first when the site offers it, then the others it
     * offers, in its order. A stored default that is switched off is no source: its texts are not public.
     *
     * @param list<string> $offered
     *
     * @return list<string>
     */
    public static function order(?string $locale, array $offered): array
    {
        return array_values(array_unique([...(null !== $locale && \in_array($locale, $offered, true) ? [$locale] : []), ...$offered]));
    }

    /**
     * The non-empty texts of these languages, in their order. A text that is not a string, as old JSON may hold, and a
     * text in any other language is skipped.
     *
     * @param array<array-key, mixed> $texts
     * @param list<string>            $order
     *
     * @return array<string, string>
     */
    public static function texts(array $texts, array $order): array
    {
        $ordered = [];

        foreach ($order as $language) {
            $text = $texts[$language] ?? null;

            if (\is_string($text) && '' !== trim($text)) {
                $ordered[$language] = trim($text);
            }
        }

        return $ordered;
    }

    private static function slug(string $text, bool $german): string
    {
        // No locale for the plain rule: an English one would write `&` as the word "and" into a French or Polish name.
        $slug = new AsciiSlugger($german ? 'de' : null)->slug($text)->lower()->toString();
        $slug = trim((string) preg_replace('/[^a-z0-9]+/', '-', $slug), '-');

        if (\strlen($slug) > self::MAX) {
            $cut = substr($slug, 0, self::MAX + 1);
            $word = strrpos($cut, '-');
            // A short word in front of a very long one must not be all that is left: then the long word is cut instead.
            $slug = rtrim(substr($cut, 0, false === $word || $word < self::MAX / 2 ? self::MAX : $word), '-');
        }

        return $slug;
    }

    /**
     * Every name the uploaded file name can give, in both spellings. Names are compared and not texts: the default
     * title kept dots until v3.2 (`Report.Final 2026`), and a title may differ from the file name in case, in spaces or
     * in a typed ending and still be nothing an editor wrote.
     *
     * @return list<string>
     */
    private static function fileNames(?string $filename): array
    {
        $names = [];

        foreach ([MediaDefaultTitle::fromFilename($filename), self::stem($filename), pathinfo($filename ?? '', \PATHINFO_FILENAME), $filename ?? ''] as $words) {
            $names[] = self::from($words);
            $names[] = self::from($words, true);
        }

        return array_values(array_unique(array_filter($names, static fn (string $name): bool => '' !== $name)));
    }

    /** The words of the file name without its ending; `prices.tar.gz` is "prices", because the download adds `.tar.gz` again. */
    private static function stem(?string $filename): string
    {
        return MediaDefaultTitle::fromFilename(preg_replace('/\.tar(\.[^.]+)$/iD', '$1', $filename ?? ''));
    }
}
