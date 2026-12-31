<?php

declare(strict_types=1);

namespace App\Core\Shared\Domain;

/**
 * Rule for a URL that is published as plain text and linked by the browser (the operator's website): `https` only, a
 * host name with at least one dot, no user info, no `@` anywhere, also not percent-encoded (so the value can never
 * look like an e-mail address), no digit sequence of six or more with optional separators after decoding (so it can
 * never carry a phone number, `https://wa.me/<number>` included, whatever the number, format or extension: R-95-05a
 * keeps numbers out of plain text), no control character or backslash after decoding, only unreserved and
 * URL-structural ASCII characters, at most 255 characters.
 */
final readonly class HttpsUrl
{
    public const int MAX_LENGTH = 255;

    private const string CHARACTERS = '/^[A-Za-z0-9\-._~:\/?#!$&()*+,;=%]+$/D';
    private const string PHONE_LIKE = '/\d(?:[\s().\/-]?\d){5,}/';
    private const string HOST = '/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/iD';

    public static function isValid(string $url): bool
    {
        if (\strlen($url) > self::MAX_LENGTH || !str_starts_with($url, 'https://') || 1 !== preg_match(self::CHARACTERS, $url)) {
            return false;
        }

        $decoded = rawurldecode($url);

        if (str_contains($decoded, '@') || str_contains($decoded, '\\') || 1 === preg_match('/[\x00-\x1F\x7F]/', $decoded) || 1 === preg_match(self::PHONE_LIKE, $decoded)) {
            return false;
        }

        $parts = parse_url($url);

        return \is_array($parts)
            && 'https' === ($parts['scheme'] ?? null)
            && !isset($parts['user'])
            && !isset($parts['pass'])
            && 1 === preg_match(self::HOST, $parts['host'] ?? '');
    }
}
