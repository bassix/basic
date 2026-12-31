<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

/**
 * What a mail server or the mailer said, without any address, whoever it belongs to: refusals like to repeat them, and what
 * enters a log or the queue of failed messages stays there after an erasure (#2827). The words around it stay, an operator
 * needs them.
 *
 * The rule names what ends a word, not what a mailbox may consist of: a word with an at sign goes as a whole.
 */
final class MailErrorText
{
    private const string PLACE = '[address]';

    /** The @, also as a link, an envelope sender, a report (xtext) or a page writes it. */
    private const string AT = '(?:@|%(?:25)*40|=40|\+40|&\#(?:64|x40);)';

    /** White space, and what an address cannot hold outside quotation marks. */
    private const string END = '\s<>()\[\]"\\\\,;:';

    private const string WORD = '[^' . self::END . ']';

    /** An answer of several lines repeats the code in each, and a line may end in the middle of an address. */
    private const string BREAK = '(?:[ \t]*\r?\n(?:\d{3}(?:[ \-](?:\d\.\d{1,3}\.\d{1,3}(?=\s))?)?)?[ \t]*)';

    /** A name in quotation marks, also as one part of a name between dots. */
    private const string QUOTED = '(?:(?<!' . self::WORD . ')' . self::WORD . '*\.)?"(?:[^"\\\\]|\\\\.){1,128}"(?:\.(?:"(?:[^"\\\\]|\\\\.){1,128}"|' . self::WORD . '+))*';

    /** The word up to the at sign. The word before a line break belongs to it if it is made like a mailbox, with a joint, or if the new line begins with a joint or the at sign. */
    private const string BEFORE = '(?<!' . self::WORD . ')(?:(?=' . self::WORD . '*\p{L}[.\-_+])' . self::WORD . '+' . self::BREAK . '){0,20}(?:' . self::WORD . '+' . self::BREAK . '(?=[.\-_+]|' . self::AT . '))?' . self::WORD . '*';

    /** The host goes on in the next line if there is nothing of it yet, or no dot. */
    private const string BROKEN_HOST = '(?:' . self::BREAK . '?[^' . self::END . '.]+\.?' . self::BREAK . '[^' . self::END . '.]+\.' . self::WORD . '+|' . self::BREAK . self::WORD . '+)';

    /** The rest of the word, or an IP address in brackets. */
    private const string AFTER = '(?:' . self::BREAK . '?\[[^\]\s]{1,64}\]|' . self::BROKEN_HOST . '|' . self::WORD . '*)';

    /** @param string $address the one the mail went to; its part before the @ goes too, because some servers name only that */
    public static function withoutAddresses(string $text, string $address = ''): string
    {
        $name = explode('@', $address)[0];
        // In angle brackets everything belongs to the address, with the name of the person in front of it if there is one.
        $text = self::replaced('~(?:"[^"\r\n]{1,128}"[ \t]*)?<(?![^<>]*://)[^<>]{0,512}?' . self::AT . '[^<>]{0,512}>~iu', '<' . self::PLACE . '>', mb_scrub($text));
        // A command that the server repeats, with a mailbox of its own that has no host.
        $text = self::replaced('~\b(RCPT TO|MAIL FROM)(:\s*)<[^<>]{1,512}>~iu', '$1$2<' . self::PLACE . '>', $text);
        $text = self::withoutLinks($text);

        if ('' !== $address) {
            $text = self::replaced('~(?<!' . self::WORD . ')' . self::WORD . '*' . self::broken($address) . self::WORD . '*~iu', self::PLACE, $text);
        }
        $text = self::replaced('~(?:' . self::QUOTED . self::BREAK . '?|' . self::BEFORE . ')' . self::AT . self::AFTER . '~iu', self::PLACE, $text);

        return self::without(explode('+', $name)[0], self::without($name, $text));
    }

    /** A link with an address keeps only its scheme and its host. */
    private static function withoutLinks(string $text): string
    {
        $links = '~\b([a-z][a-z0-9+.\-]*://)([^\s<>"/?\#]*)((?:[^\s<>"]*' . self::AT . self::BROKEN_HOST . ')|[^\s<>"]*)~iu';

        return preg_replace_callback($links, static function (array $link): string {
            if (1 !== preg_match('~' . self::AT . '~i', $link[2] . $link[3])) {
                return $link[0];
            }
            // The full stop or bracket behind it belongs to the sentence.
            $end = 1 === preg_match('~[)\].,;:]+$~D', $link[3], $match) ? $match[0] : '';

            return $link[1] . (1 === preg_match('~^[\p{L}\p{N}.\-]+(?::\d+)?$~Du', $link[2]) ? $link[2] . '/' : '') . self::PLACE . $end;
        }, $text) ?? self::PLACE;
    }

    /** Only as a whole word: somebody else's longer name stays as it is. */
    private static function without(string $word, string $text): string
    {
        return '' === $word ? $text : self::replaced('~(?<![\p{L}\p{N}])' . self::broken($word) . '(?![\p{L}\p{N}])~iu', self::PLACE, $text);
    }

    /** A line may end anywhere in it. */
    private static function broken(string $word): string
    {
        return implode(self::BREAK . '?', array_map(static fn (string $letter): string => '@' === $letter ? self::AT : preg_quote($letter, '~'), mb_str_split(mb_scrub($word))));
    }

    /** A text that cannot be searched is not written down. */
    private static function replaced(string $pattern, string $place, string $text): string
    {
        return preg_replace($pattern, $place, $text) ?? self::PLACE;
    }
}
