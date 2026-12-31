<?php

declare(strict_types=1);

namespace App\Core\Insights\Application;

use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\SensitiveRoutePaths;
use App\Core\Shared\Domain\ContentContacts;

/**
 * One validated message of the public app (R-34-05, R-95-80..86): a page view or a missing page, the route path
 * without query and fragment, and for the first page of a visit the host name (never the address) of the referring
 * site. The payload is closed: an unknown field, a wrong type or a value outside the shape is refused with 422 and
 * nothing is repaired or stripped, so a query string can never be stored by accident.
 */
final readonly class UsageHit
{
    public const string PAGE_VIEW = 'pageview';

    public const string NOT_FOUND = 'notfound';

    private const int PATH_MAX = 200;

    private const string SEGMENT = '(?:[A-Za-z0-9._~-]|%[0-9A-Fa-f]{2}){1,80}';

    private const string HOST = '~\A(?=.{4,200}\z)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,24}|xn--[a-z0-9-]{2,59})\z~D';

    /** Long random-looking segments (hex, UUIDs, base64url, letter-and-digit runs) are link tokens or ids, not page names. */
    private const array TOKEN = ['~\A[0-9a-fA-F]{16,}\z~D', '~\A[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}\z~D', '~\A(?=[^A-Z]*[A-Z])(?=[^a-z]*[a-z])(?=\D*\d)[A-Za-z0-9_-]{22,}\z~D', '~\A(?=[^0-9]*[0-9])(?=[^a-z]*[a-z])[a-z0-9_]{20,}\z~D'];

    private function __construct(public string $kind, public string $path, public ?string $referrer)
    {
    }

    /**
     * @param array<array-key, mixed> $payload
     * @param list<string>            $locales the language prefixes of the site
     * @param string                  $ownHost the host of the site: a referrer from itself is no referrer
     *
     * @throws Rejected `validation`, with the failing fields
     */
    public static function fromPayload(array $payload, array $locales, string $ownHost): self
    {
        $invalid = [];
        $kind = $payload['event'] ?? null;
        $path = $payload['path'] ?? null;
        $referrer = $payload['referrer'] ?? null;

        if ([] !== array_diff(array_keys($payload), ['event', 'path', 'referrer'])) {
            $invalid[] = 'payload';
        }

        if (!\in_array($kind, [self::PAGE_VIEW, self::NOT_FOUND], true)) {
            $invalid[] = 'event';
        }
        $path = \is_string($path) ? self::path($path, self::NOT_FOUND === $kind, $locales) : null;

        if (null === $path) {
            $invalid[] = 'path';
        }

        if (null !== $referrer && (!\is_string($referrer) || null === ($referrer = self::host($referrer)))) {
            $invalid[] = 'referrer';
        }

        if ([] !== $invalid || !\is_string($kind) || !\is_string($path)) {
            throw new Rejected(Rejection::Validation, violations: array_map(static fn (string $field): array => ['field' => $field, 'code' => 'invalid'], $invalid));
        }

        return new self($kind, $path, \is_string($referrer) && $referrer !== strtolower($ownHost) ? $referrer : null);
    }

    /**
     * The path with `:token` for every segment that opens something or names a person: link tokens and ids, everything with
     * an at sign, and the telephone numbers the website hides. Also applied to what older versions stored. `:token` can be
     * longer than what it replaces (`%40`), so a path at the limit of the column ends with `:token` for what no longer fits:
     * its count never goes to the page above it.
     */
    public static function masked(string $path): string
    {
        $masked = implode('/', array_map(static fn (string $segment): string => self::opaque($segment) ? ':token' : $segment, explode('/', self::withoutAccessLink($path))));

        if (\strlen($masked) <= self::PATH_MAX) {
            return $masked;
        }

        do {
            $masked = substr($masked, 0, (int) strrpos($masked, '/'));
        } while (\strlen($masked . '/:token') > self::PATH_MAX);

        return $masked . '/:token';
    }

    /** Count the same clean route as the browser, including old :token buckets and links on missing pages. */
    private static function withoutAccessLink(string $path): string
    {
        // Each replacement removes two bytes. Bound the work even for oversized imported paths.
        $decoded = $path;

        for ($layer = 0;; ++$layer) {
            if ($layer >= intdiv(self::PATH_MAX, 2)) {
                return '/:token';
            }
            $next = rawurldecode($decoded);

            if ($next === $decoded) {
                break;
            }
            $decoded = $next;
        }
        $end = null;

        foreach (SensitiveRoutePaths::NEWSLETTER_TOKEN_PREFIXES as $prefix) {
            $start = stripos($decoded, $prefix);

            if (false !== $start && (null === $end || $start < $end)) {
                $end = $start + \strlen($prefix) - 1;
            }
        }

        if (null === $end) {
            return $path;
        }

        // Never introduce decoded bytes into a bucket. An encoded route can have different segment boundaries.
        return substr($path, 0, $end) === substr($decoded, 0, $end) ? substr($path, 0, $end) : '/:token';
    }

    private static function opaque(string $segment): bool
    {
        foreach (self::TOKEN as $token) {
            if (1 === preg_match($token, $segment)) {
                return true;
            }
        }

        // The browser encodes a path once, so a link that was encoded before arrives with two layers (`%2540`). Both are
        // read, because the second one can also add a letter that hides a number (`0211-7654321%2541`).
        for ($layer = 0, $text = $segment; $layer < 2; ++$layer) {
            $text = rawurldecode($text);
            $shown = mb_scrub($text, 'UTF-8');

            // the at sign on its own: in `profile%2Fname%40example.org` the slash would make the contact a part of an address
            if (str_contains($shown, '@') || ContentContacts::omit($shown) !== $shown) {
                return true;
            }
        }

        return false;
    }

    /**
     * The normalized route path, or null if it is not one: a language prefix (optional for missing pages), at most seven
     * segments, no query, no fragment, link tokens and persons masked.
     *
     * @param list<string> $locales
     */
    private static function path(string $path, bool $missing, array $locales): ?string
    {
        $pattern = '#\A(?<path>(?:/' . self::SEGMENT . '){' . ($missing ? '0' : '1') . ',7})/?\z#D';

        if (\strlen($path) > self::PATH_MAX || 1 !== preg_match($pattern, $path, $found)) {
            return null;
        }
        $segments = array_values(array_filter(explode('/', $found['path']), static fn (string $segment): bool => '' !== $segment));

        if ([] !== $segments && (\in_array('.', $segments, true) || \in_array('..', $segments, true))) {
            return null;
        }

        if (!$missing && !\in_array($segments[0] ?? '', $locales, true)) {
            return null;
        }

        return self::masked('/' . implode('/', $segments));
    }

    /** The registrable-looking host of a referrer: lower case, no `www.`, at least two labels; null for anything that is not a bare host name. */
    private static function host(string $host): ?string
    {
        $host = preg_replace('~\Awww\.~D', '', strtolower($host)) ?? '';

        return 1 === preg_match(self::HOST, $host) ? $host : null;
    }
}
