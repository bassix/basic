<?php

declare(strict_types=1);

namespace App\Tests\Unit\Mail;

use App\Core\Mail\Application\DnsResolver;
use App\Core\Mail\Application\MailDiagnostics;
use App\Core\Shared\Application\MailConfiguration;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Symfony\Component\Cache\Adapter\ArrayAdapter;

/** AK-30-02, R-33-35: SPF, DKIM, DMARC and MX states from a stubbed resolver, with the DKIM-covers-List-Unsubscribe warning. */
#[Group('critical')]
final class MailDiagnosticsTest extends TestCase
{
    public function testEveryRecordIsPresentMissingMalformedOrUnavailableAndTheWarningsAlwaysAppear(): void
    {
        $dns = $this->dns([
            'example.com'                    => ['v=spf1 include:_spf.example.net -all', 'v=spf1 -all'],
            'default._domainkey.example.com' => [],
            '_dmarc.example.com'             => ['v=DMARC1; p=reject'],
        ], mx: null);
        $result = $this->diagnostics($dns)->check();

        self::assertSame('example.com', $result['domain']);
        self::assertSame(['spf' => 'spf.multiple', 'dkim' => 'dkim.missing', 'dmarc' => 'dmarc.present', 'mx' => 'mx.unavailable'], array_column($result['checks'], 'code', 'name'));
        self::assertSame(['syntax_error', 'missing', 'present', 'unavailable'], array_column($result['checks'], 'state'));
        self::assertSame(['dkim_list_unsubscribe', 'dmarc_alignment'], $result['warnings']);
        self::assertSame('presence_is_no_proof', $result['note']);
    }

    public function testOnlyTheConfiguredDomainAndFixedLabelsAreLookedUpAndTheSelectorMustBeALabel(): void
    {
        $dns = $this->dns([], mx: ['mx.example.net']);
        $diagnostics = $this->diagnostics($dns, 's2026');
        $diagnostics->check();
        $diagnostics->check();

        self::assertSame(['example.com', 's2026._domainkey.example.com', '_dmarc.example.com'], $dns->asked, 'asked once, the second call is cached');
        $invalid = $this->diagnostics($dns, 'evil.example.net#')->check();
        self::assertSame('', $invalid['selector']);
        self::assertSame(['name' => 'dkim', 'state' => 'syntax_error', 'code' => 'dkim.invalid_selector'], $invalid['checks'][1]);
        self::assertSame(['example.com', 's2026._domainkey.example.com', '_dmarc.example.com', 'example.com', '_dmarc.example.com'], $dns->asked, 'The invalid selector is never looked up.');
    }

    private function diagnostics(DnsResolver $dns, string $selector = 'default'): MailDiagnostics
    {
        return new MailDiagnostics($dns, new MailConfiguration('null://null', 'noreply@example.com', '', '', 600), new ArrayAdapter(), $selector);
    }

    /**
     * @param array<string,list<string>> $txt
     * @param list<string>|null          $mx
     */
    private function dns(array $txt, ?array $mx): StubDnsResolver
    {
        return new StubDnsResolver($txt, $mx);
    }
}

final class StubDnsResolver implements DnsResolver
{
    /** @var list<string> */
    public array $asked = [];

    /**
     * @param array<string,list<string>> $txt
     * @param list<string>|null          $mx
     */
    public function __construct(private readonly array $txt, private readonly ?array $mx)
    {
    }

    public function txt(string $name): array
    {
        $this->asked[] = $name;

        return $this->txt[$name] ?? [];
    }

    public function mx(string $name): ?array
    {
        return $this->mx;
    }
}
