<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Application;

use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\SensitiveRoutePaths;

/**
 * The tokens of the newsletter (R-30-13, R-30-15, R-33-03). The confirmation token has 128 random bits as 22 URL-safe
 * characters and is stored only as `HMAC-SHA256("newsletter-confirm|token", NEWSLETTER_SECRET)`. The unsubscribe token is not
 * stored at all: it is the subscriber id with its own HMAC (`<32 hex>.<32 hex>`), so a campaign can build the link for
 * every subscriber, it lives until the subscriber is erased, and it names no address. A token of one kind never matches
 * the other; comparisons run in constant time. The key is `NEWSLETTER_SECRET` (APP_SECRET when empty): rotating it invalidates every open confirmation link, every unsubscribe link already mailed and the  hashes of erased addresses (docs/newsletter.md). The preference token is signed with its
 * expiry (`<32 hex>.<8 hex unix time>.<32 hex>`, `app.newsletter.preference_ttl_days` after the mail was built, 90 by default): a forwarded mail
 * stops opening the preference centre and every mail carries a fresh link; the unsubscribe link never expires, so leaving always works.
 */
final readonly class NewsletterTokens
{
    private const string CONFIRM_SHAPE = '/^[A-Za-z0-9_-]{22}$/D';
    private const string UNSUBSCRIBE_SHAPE = '/^([0-9a-f]{8})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{12})\.([0-9a-f]{32})$/D';

    private const string PREFERENCES_SHAPE = '/^([0-9a-f]{8})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{12})\.([0-9a-f]{8})\.([0-9a-f]{32})$/D';

    private string $base;

    public function __construct(private string $secret, string $publicBaseUrl, private Clock $clock, private int $preferenceTtlDays)
    {
        if (\strlen($secret) < 16) {
            throw new \LogicException('NEWSLETTER_SECRET (or APP_SECRET) must be at least 16 characters long.');
        }
        $this->base = rtrim($publicBaseUrl, '/');
    }

    /** @return array{raw: string, hash: string} */
    public function issueConfirmation(): array
    {
        $raw = rtrim(strtr(base64_encode(random_bytes(16)), '+/', '-_'), '=');

        return ['raw' => $raw, 'hash' => $this->hash('newsletter-confirm|' . $raw)];
    }

    /** The stored form of a submitted token, or null when the input cannot be a token at all. */
    public function confirmationHash(#[\SensitiveParameter] mixed $raw): ?string
    {
        return \is_string($raw) && 1 === preg_match(self::CONFIRM_SHAPE, $raw) ? $this->hash('newsletter-confirm|' . $raw) : null;
    }

    public function unsubscribeToken(string $subscriberId): string
    {
        return str_replace('-', '', $subscriberId) . '.' . substr($this->hash('newsletter-unsubscribe|' . $subscriberId), 0, 32);
    }

    /** The one-click target of a subscriber: `POST` unsubscribes (RFC 8058), `GET` only leads to the page. */
    public function unsubscribeUrl(string $subscriberId): string
    {
        return $this->base . SensitiveRoutePaths::NEWSLETTER_TOKEN_PREFIXES['unsubscribe'] . $this->unsubscribeToken($subscriberId);
    }

    /** The link of a preview or test mail: not a token, so a click or a one-click POST on it changes nothing (R-30-32). */
    public function testUnsubscribeUrl(): string
    {
        return $this->base . SensitiveRoutePaths::NEWSLETTER_TOKEN_PREFIXES['unsubscribe'] . 'test';
    }

    /** The token of the preference centre: its own kind (another label) and valid for the configured days, so a link of one kind never opens the other (R-30-16). */
    public function preferencesToken(string $subscriberId): string
    {
        $expires = \sprintf('%08x', $this->clock->now()->getTimestamp() + max(1, $this->preferenceTtlDays) * 86400);

        return str_replace('-', '', $subscriberId) . '.' . $expires . '.' . $this->preferencesMac($subscriberId, $expires);
    }

    public function preferencesUrl(string $subscriberId, string $locale): string
    {
        return $this->base . '/' . $locale . SensitiveRoutePaths::NEWSLETTER_TOKEN_PREFIXES['preferences'] . $this->preferencesToken($subscriberId);
    }

    /** The preference link of a preview or test mail: no token, so it opens nothing; it carries the language prefix of the page. */
    public function testPreferencesUrl(string $locale): string
    {
        return $this->base . '/' . $locale . SensitiveRoutePaths::NEWSLETTER_TOKEN_PREFIXES['preferences'] . 'test';
    }

    /** @return array{id: string, expired: bool}|null the subscriber of a genuine preference token and whether it ran out; null for anything else */
    public function openPreferences(#[\SensitiveParameter] mixed $token): ?array
    {
        if (!\is_string($token) || 1 !== preg_match(self::PREFERENCES_SHAPE, $token, $m)) {
            return null;
        }
        $id = $m[1] . '-' . $m[2] . '-' . $m[3] . '-' . $m[4] . '-' . $m[5];

        if (!hash_equals($this->preferencesMac($id, $m[6]), $m[7])) {
            return null;
        }

        return ['id' => $id, 'expired' => hexdec($m[6]) < $this->clock->now()->getTimestamp()];
    }

    /** The subscriber id of a valid unsubscribe token, null for anything else. */
    public function subscriberOf(#[\SensitiveParameter] mixed $token): ?string
    {
        if (!\is_string($token) || 1 !== preg_match(self::UNSUBSCRIBE_SHAPE, $token, $m)) {
            return null;
        }
        $id = $m[1] . '-' . $m[2] . '-' . $m[3] . '-' . $m[4] . '-' . $m[5];

        return hash_equals($this->unsubscribeToken($id), $token) ? $id : null;
    }

    /** The key under which an erased address is remembered. */
    public function addressHash(string $address): string
    {
        return $this->hash('newsletter-address|' . mb_strtolower(trim($address)));
    }

    public function confirmationLink(string $locale, #[\SensitiveParameter] string $raw): string
    {
        return $this->base . '/' . $locale . SensitiveRoutePaths::NEWSLETTER_TOKEN_PREFIXES['confirm'] . $raw;
    }

    private function preferencesMac(string $subscriberId, string $expires): string
    {
        return substr($this->hash('newsletter-preferences|' . $subscriberId . '|' . $expires), 0, 32);
    }

    private function hash(#[\SensitiveParameter] string $data): string
    {
        return hash_hmac('sha256', $data, $this->secret);
    }
}
