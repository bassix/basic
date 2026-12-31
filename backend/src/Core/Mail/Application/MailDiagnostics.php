<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

use App\Core\Shared\Application\MailConfiguration;
use Psr\Cache\CacheItemPoolInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;

/**
 * SPF, DKIM, DMARC and MX of the configured sending domain (R-33-35, R-30-02). Presence only: a record proves neither
 * that mail is DKIM-signed nor that DMARC aligns, and the starter cannot sign (the operator's MTA does). The only host
 * looked up is the domain of MAIL_FROM_ADDRESS plus the fixed labels `_dmarc` and `<selector>._domainkey`; the selector
 * comes from the environment and is a validated label. Results are cached for an hour, a failed lookup is `unavailable` and never blocks.
 */
final readonly class MailDiagnostics
{
    public const int CACHE_SECONDS = 3600;
    public const int RETRY_SECONDS = 120;
    private const string SELECTOR = '/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/';

    /** @param string $selector the DKIM selector of the operator's mail server (`MAIL_DKIM_SELECTOR`, default `default`) */
    public function __construct(private DnsResolver $dns, private MailConfiguration $mail, private CacheItemPoolInterface $cache, #[Autowire('%env(MAIL_DKIM_SELECTOR)%')] private string $selector = 'default')
    {
    }

    /**
     * @return array{domain:?string,selector:string,checks:list<array{name:string,state:string,code:string}>,warnings:list<string>,note:string}
     */
    public function check(): array
    {
        $selector = strtolower($this->selector);

        $validSelector = 1 === preg_match(self::SELECTOR, $selector);
        // Invalid configuration is an actionable diagnostic, never an arbitrary DNS target or reflected raw value.
        $selector = $validSelector ? $selector : '';
        $at = strrchr($this->mail->fromAddress, '@');
        $domain = false === $at ? '' : substr($at, 1);
        $domain = 1 === preg_match('/^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$/i', $domain) ? strtolower($domain) : null;
        $warnings = ['dkim_list_unsubscribe', 'dmarc_alignment'];
        $note = 'presence_is_no_proof';

        if (null === $domain) {
            return ['domain' => null, 'selector' => $selector, 'checks' => [], 'warnings' => $warnings, 'note' => $note];
        }
        $item = $this->cache->getItem('mail_diagnostics_' . hash('sha256', $domain . '|' . $selector));

        if ($item->isHit() && \is_array($item->get())) {
            /** @var array{domain:?string,selector:string,checks:list<array{name:string,state:string,code:string}>,warnings:list<string>,note:string} $cached */
            $cached = $item->get();

            return $cached;
        }
        $result = ['domain' => $domain, 'selector' => $selector, 'checks' => [
            $this->record('spf', $this->dns->txt($domain), static fn (string $text): bool => str_starts_with(strtolower($text), 'v=spf1'), static fn (array $matches): ?string => 1 === \count($matches) ? null : 'multiple'),
            $validSelector ? $this->record('dkim', $this->dns->txt($selector . '._domainkey.' . $domain), static fn (string $text): bool => 1 === preg_match('/^v=DKIM1\b/i', $text) || 1 === preg_match('/(^|;)\s*p=/i', $text), static fn (array $matches): ?string => 1 === preg_match('/(^|;)\s*p=\s*(;|$)/', $matches[0]) ? 'revoked' : null) : ['name' => 'dkim', 'state' => 'syntax_error', 'code' => 'dkim.invalid_selector'],
            $this->record('dmarc', $this->dns->txt('_dmarc.' . $domain), static fn (string $text): bool => str_starts_with(strtolower($text), 'v=dmarc1'), static fn (array $matches): ?string => 1 === \count($matches) && 1 === preg_match('/;\s*p=(none|quarantine|reject)\b/i', $matches[0]) ? null : 'invalid'),
            $this->mx($this->dns->mx($domain)),
        ], 'warnings' => $warnings, 'note' => $note];
        $unavailable = [] !== array_filter($result['checks'], static fn (array $check): bool => 'unavailable' === $check['state']);
        // A failed lookup is retried soon, not kept for the hour.
        $item->set($result)->expiresAfter($unavailable ? self::RETRY_SECONDS : self::CACHE_SECONDS);
        $this->cache->save($item);

        return $result;
    }

    /**
     * @param list<string>|null               $texts
     * @param callable(string): bool          $isRecord
     * @param callable(list<string>): ?string $defect   a code when the matching records are malformed, null when fine
     *
     * @return array{name:string,state:string,code:string}
     */
    private function record(string $name, ?array $texts, callable $isRecord, callable $defect): array
    {
        if (null === $texts) {
            return ['name' => $name, 'state' => 'unavailable', 'code' => $name . '.unavailable'];
        }
        $matches = array_values(array_filter($texts, $isRecord));

        if ([] === $matches) {
            return ['name' => $name, 'state' => 'missing', 'code' => $name . '.missing'];
        }
        $problem = $defect($matches);

        return null === $problem ? ['name' => $name, 'state' => 'present', 'code' => $name . '.present'] : ['name' => $name, 'state' => 'syntax_error', 'code' => $name . '.' . $problem];
    }

    /**
     * @param list<string>|null $targets
     *
     * @return array{name:string,state:string,code:string}
     */
    private function mx(?array $targets): array
    {
        return match (true) {
            null === $targets => ['name' => 'mx', 'state' => 'unavailable', 'code' => 'mx.unavailable'],
            [] === $targets   => ['name' => 'mx', 'state' => 'missing', 'code' => 'mx.missing'],
            default           => ['name' => 'mx', 'state' => 'present', 'code' => 'mx.present'],
        };
    }
}
