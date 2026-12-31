<?php

declare(strict_types=1);

namespace App\Core\Shared\Domain;

/** Conservative contact detection for editorial text; URL/path tokens are deliberately opaque. */
final class ContentContacts
{
    private const int MAX_TEXT_BYTES = 16384;
    // A valid phone match has at most fifteen digits and eight separators between digits.
    private const int PHONE_LOOKAHEAD_BYTES = 160;
    private const string TOKEN_PATTERN = '~[^\s<>"\x27]++|[\s<>"\x27]~u';

    // Bound every run and repetition; possessive quantifiers prevent retrying failed domain/local parts.
    private const string ATOM = '[a-z0-9!#$%&\x27*+/=?^_`{|}\x7e-]';
    private const string LABEL = '[a-z0-9][a-z0-9-]{0,62}+(?<!-)';
    private const string PATTERN = '~(?:[a-z][a-z0-9+.-]{0,31}+://|www\.|(?<![\w])(?:/[\w.-]{1,255}+|[a-z][\w.-]{0,254}+/))[^\s<>]{0,16384}+(*SKIP)(*F)'
        . '|(?<email>(?<![\w@.!#$%&\x27*+/=?^_`{|}\x7e-])' . self::ATOM . '{1,64}+(?:\.' . self::ATOM . '{1,64}+){0,63}+@' . self::LABEL . '(?:\.' . self::LABEL . '){1,126}+(?![\w@-])(?=[,;:!?)}\].]{0,16384}+(?:[\s<>"\x27]|$)))'
        . '|(?<emailFallback>(?<![^\s<>"\x27])(?=[^\s<>"\x27]{0,16384}@)[^\s<>"\x27]{1,16384}+)'
        . '|(?<phoneFallback>(?<![\w/+.,-])(?:\+[1-9]|00[1-9]|\(0[1-9]|0[1-9])[ ()/.0-9-]{15,16384}+(?:(?<=\s)|(?![\w/+-]|[.,]\d)))'
        . '|(?<phone>(?<![\w/+.,-])(?:\+[1-9]|00[1-9]|\(0[1-9]|0[1-9])(?:[ ()/.-]{0,8}+[0-9]){1,14}+(?![\w/+-]|[.,]\d))~iu';

    /** @param callable(string, string): string $contact */
    public static function replace(string $text, callable $contact): string
    {
        if (false === preg_match_all(self::TOKEN_PATTERN, $text, $tokens, \PREG_OFFSET_CAPTURE)) {
            return '';
        }

        $result = [];
        $chunk = '';
        $offset = 0;

        foreach ($tokens[0] as [$token, $at]) {
            if (\strlen($chunk) + \strlen($token) > self::MAX_TEXT_BYTES && '' !== $chunk) {
                // Keep complete trailing tokens as lookahead, so a phone crossing a cut is matched whole.
                $limit = 0;

                if (false === preg_match_all(self::TOKEN_PATTERN, $chunk, $boundaries, \PREG_OFFSET_CAPTURE)) {
                    return '';
                }

                foreach ($boundaries[0] as [, $candidateAt]) {
                    if ($candidateAt > \strlen($chunk) - self::PHONE_LOOKAHEAD_BYTES) {
                        break;
                    }
                    $limit = $candidateAt;
                }

                if (0 === $limit || \strlen($chunk) - $limit + \strlen($token) > self::MAX_TEXT_BYTES) {
                    $limit = \strlen($chunk);
                }

                $processed = self::replaceChunk($chunk, $contact, $text, $offset, $limit);

                if (null === $processed) {
                    return '';
                }
                [$output, $consumed] = $processed;
                $result[] = $output;
                $chunk = substr($chunk, $consumed);
                $offset += $consumed;
            }

            if (\strlen($token) > self::MAX_TEXT_BYTES) {
                if ('' !== $chunk) {
                    $processed = self::replaceChunk($chunk, $contact, $text, $offset, \strlen($chunk));

                    if (null === $processed) {
                        return '';
                    }
                    $result[] = $processed[0];
                    $chunk = '';
                }

                // Never split an oversized token: contact-bearing tokens fail closed; prose stays intact.
                $digits = preg_match('/[0-9]{6}/', $token);

                if (false === $digits) {
                    return '';
                }
                $kind = str_contains($token, '@') ? 'email' : (1 === $digits ? 'phone' : null);
                $result[] = null === $kind ? $token : $contact($kind, $token);
                $offset = $at + \strlen($token);
            } else {
                $chunk .= $token;
            }
        }

        $processed = self::replaceChunk($chunk, $contact, $text, $offset, \strlen($chunk));

        return null === $processed ? '' : implode('', $result) . $processed[0];
    }

    /** Plain-text channels (SEO, feeds, cards) cannot contain a browser-decoded span. */
    public static function omit(string $text): string
    {
        return self::replace($text, static fn (string $kind, string $value): string => '');
    }

    /**
     * @param callable(string, string): string $contact
     *
     * @return array{string, int}|null
     */
    private static function replaceChunk(string $chunk, callable $contact, string $text, int $base, int $limit): ?array
    {
        if (false === preg_match_all(self::PATTERN, $chunk, $matches, \PREG_SET_ORDER|\PREG_OFFSET_CAPTURE)) {
            return null;
        }
        $result = [];
        $offset = 0;

        foreach ($matches as $match) {
            $value = $match[0][0];
            $at = $match[0][1];

            if ($at >= $limit) {
                break;
            }
            $matchedBytes = \strlen($value);
            $suffix = '';

            if ('' !== ($match['phoneFallback'][0] ?? '')) {
                $value = rtrim($value, " \t\n\r\0\x0B.");
                $suffix = substr($match[0][0], \strlen($value));
            }

            if ('' !== ($match['email'][0] ?? '') || '' !== ($match['emailFallback'][0] ?? '')) {
                $kind = 'email';
            } else {
                $kind = self::phone($value, substr($text, max(0, $base + $at - 80), min(80, $base + $at)), '' !== ($match['phoneFallback'][0] ?? '')) ? 'phone' : null;
            }
            $result[] = substr($chunk, $offset, $at - $offset);
            $result[] = (null === $kind ? $value : $contact($kind, $value)) . $suffix;
            $offset = $at + $matchedBytes;
            $limit = max($limit, $offset);
        }

        return [implode('', $result) . substr($chunk, $offset, $limit - $offset), $limit];
    }

    private static function phone(string $value, string $before, bool $padded = false): bool
    {
        $digits = preg_replace('/\D/', '', $value);

        if (null === $digits) {
            return true;
        }

        // National numbers need a separator: a plain integer is not enough evidence. Dates, versions and IDs
        // stay text, even when their leading zero and digit count happen to resemble a telephone number.
        if (\strlen($digits) < 7) {
            return $padded && \strlen($value) > self::PHONE_LOOKAHEAD_BYTES;
        }

        if (\strlen($digits) > 15) {
            return $padded;
        }
        $separator = preg_match('/[ ()\/.-]/', $value);

        if (false === $separator) {
            return true;
        }

        if (!str_starts_with($value, '+') && !str_starts_with($value, '00') && 0 === $separator) {
            return false;
        }

        foreach ([
            ['/^0?\d{1,2}[.\/-]0?\d{1,2}[.\/-]\d{2,4}$/', $value],
            ['/^(?:0\d{1,2}[.-]){2,}\d{1,4}$/', $value],
            ['/(?:\b(?:id|order|invoice|isbn|version|ref|sku)(?:\s+(?:number|no))?\s*[:#-]?\s*|\bEUR\s*)$/i', $before],
            ['/^\d{3}-\d-/', $value],
        ] as [$pattern, $subject]) {
            $excluded = preg_match($pattern, $subject);

            if (false === $excluded) {
                return true;
            }

            if (1 === $excluded) {
                return false;
            }
        }

        return true;
    }
}
