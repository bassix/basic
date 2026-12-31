<?php

declare(strict_types=1);

namespace App\Core\Mail\Domain;

use App\Core\Shared\Domain\MailAddress;

/**
 * The Message-ID of a mail: the id of its MailIntent at the domain of the site (#3057). It is only a name. A report about a
 * mail needs MailProof as well, and an answer needs the right sender, so nobody gains anything by guessing one.
 */
final class MessageId
{
    /** What every mail carried until v3.11, and what a site still uses that has no public name of its own. */
    public const string NO_SITE = 'basic.invalid';

    /** The column of the outbox. A longer one is never ours. */
    public const int MAX_LENGTH = 255;

    /**
     * Endings that no public site has. Every other one counts as public (decided in #3057): the name has to be unique and must
     * not tell an internal one of these kinds, and a list of public endings would need updates for that.
     *
     * - RFC 2606 and 6761: test, example, invalid, localhost, example.com, example.net, example.org
     * - RFC 6762: local; its appendix G: intranet, internal, private, corp, home, lan
     * - RFC 7686: onion. RFC 8375: home.arpa. RFC 9476: alt
     * - ICANN: internal is reserved for private use (2024); corp, home and mail are never delegated (2018)
     * - localdomain: the usual name of a computer without a domain
     */
    private const array INTERNAL = ['test', 'example', 'invalid', 'localhost', 'example.com', 'example.net', 'example.org', 'local', 'intranet', 'internal', 'private', 'corp', 'home', 'lan', 'onion', 'home.arpa', 'alt', 'mail', 'localdomain'];

    /** The domain of the sender, otherwise the host of APP_PUBLIC_BASE_URL. Both are settings and are not trusted to be fit for a header. */
    public static function of(string $intentId, string $from, string $publicBaseUrl): string
    {
        $host = parse_url($publicBaseUrl, \PHP_URL_HOST);

        foreach ([substr((string) strrchr($from, '@'), 1), \is_string($host) ? $host : ''] as $name) {
            $domain = self::publicName($name);

            if (null !== $domain && self::fits(self::at($intentId, $domain))) {
                return self::at($intentId, $domain);
            }
        }

        return self::at($intentId, self::NO_SITE);
    }

    public static function fits(string $messageId): bool
    {
        return \strlen($messageId) <= self::MAX_LENGTH;
    }

    /** The form until v3.11, for a mail that was tried before the update. */
    public static function old(string $intentId): string
    {
        return self::at($intentId, self::NO_SITE);
    }

    /** The Message-ID in the header of a prepared mail, if it belongs to this intent. */
    public static function inMail(string $bytes, string $intentId): ?string
    {
        return 1 === preg_match('/^Message-ID: (<' . preg_quote($intentId, '/') . '@[a-z0-9.-]+>)\r?$/m', explode("\r\n\r\n", $bytes, 2)[0], $match) ? $match[1] : null;
    }

    private static function at(string $intentId, string $domain): string
    {
        return '<' . $intentId . '@' . $domain . '>';
    }

    private static function publicName(string $host): ?string
    {
        $name = '' === $host || \strlen($host) > 253 ? false : idn_to_ascii($host, \IDNA_NONTRANSITIONAL_TO_ASCII, \INTL_IDNA_VARIANT_UTS46);

        if (!\is_string($name) || !MailAddress::isDomain($name)) {
            return null;
        }

        return array_any(self::INTERNAL, static fn (string $ending): bool => str_ends_with('.' . $name, '.' . $ending)) ? null : $name;
    }
}
