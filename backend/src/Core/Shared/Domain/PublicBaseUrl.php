<?php

declare(strict_types=1);

namespace App\Core\Shared\Domain;

/** Trusted APP_PUBLIC_BASE_URL configuration, never an operator- or user-entered URL. */
final readonly class PublicBaseUrl
{
    public static function isValid(string $url): bool
    {
        // FILTER_VALIDATE_URL checks DNS names, IPv4, bracketed IPv6 and port ranges. The shape excludes
        // userinfo, queries, fragments and empty ports while allowing localhost and an optional base path.
        if (false === filter_var($url, \FILTER_VALIDATE_URL) || 1 !== preg_match('~\Ahttps://(?:\[[^\]]+\]|[^:/?#@]+)(?::[0-9]+)?(?:/[^?#]*)?\z~', $url)) {
            return false;
        }
        $decoded = rawurldecode($url);

        if (str_contains($decoded, '\\') || 1 === preg_match('/[\x00-\x1F\x7F]/', $decoded) || 1 === preg_match('/%(?![0-9a-f]{2})/i', $url)) {
            return false;
        }
        $path = parse_url($url, \PHP_URL_PATH);

        return !\is_string($path) || 1 !== preg_match('~(?:^|/)\.{1,2}(?:/|$)~', rawurldecode($path));
    }
}
