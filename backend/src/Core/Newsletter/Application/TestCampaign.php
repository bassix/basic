<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Application;

use App\Core\Mail\Application\MailContentRenderer;
use App\Core\Mail\Application\MailDispatcher;
use App\Core\Mail\Application\MailTestRecipientCatalog;
use App\Core\Shared\Application\BrandingSnapshot;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\NotificationRequest;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\Transaction;
use App\Core\Site\Application\OperatorMailFooter;
use App\Core\Site\Application\SiteBrand;
use App\Core\Site\Application\SiteBrandReader;
use Psr\Log\LoggerInterface;

/**
 * Preview and test send (R-30-32). The preview renders the text the editor holds, saved or not, through the same
 * renderer and layout as the real mail; it stores and sends nothing. A test mail goes only to the internal addresses of
 * the operator configuration (never to a subscriber), carries "[Test]" in the subject and an unsubscribe link that does
 * nothing, and is limited per account and hour. Demo subscriber addresses are excluded even from that internal catalog.
 */
final readonly class TestCampaign
{
    public const int MAX_RECIPIENTS = 5;

    public function __construct(
        private NewsletterHolds $holds,
        private MailContentRenderer $renderer,
        private MailDispatcher $mails,
        private MailTestRecipientCatalog $catalog,
        private CampaignAudience $audience,
        private NewsletterBudgets $budgets,
        private NewsletterTokens $tokens,
        private Campaigns $campaigns,
        private SiteBrandReader $brand,
        private OperatorMailFooter $footer,
        private Transaction $transaction,
        private Clock $clock,
        private LoggerInterface $securityLogger,
    ) {
    }

    /**
     * @param array<array-key, mixed> $input `{locale, subject, preheader, body, nameVariant?}`
     *
     * @return array{locale: string, subject: string, preheader: string, html: string, text: string}
     */
    public function preview(array $input): array
    {
        $brand = $this->siteBrand();
        $locale = $input['locale'] ?? null;

        if (!\is_string($locale) || [] !== array_diff(array_keys($input), ['locale', 'subject', 'preheader', 'body', 'nameVariant'])) {
            throw new Rejected(Rejection::InvalidRequest);
        }
        $name = $this->sampleName(\array_key_exists('nameVariant', $input) ? $input['nameVariant'] : 'sample');
        $version = CampaignContent::normalise(['name' => 'preview', 'content' => [$locale => array_diff_key($input, ['locale' => 1, 'nameVariant' => 1])]], $brand->locales)['content'][$locale] ?? ['subject' => '', 'preheader' => '', 'body' => ''];
        $mail = $this->renderer->render($this->request('preview', 'preview@example.com', $locale, $brand, $version, $name));

        return ['locale' => $locale, 'subject' => $mail['subject'], 'preheader' => $version['preheader'], 'html' => $mail['html'], 'text' => $mail['text']];
    }

    /** @return list<string> the addresses a test mail may go to */
    public function recipients(): array
    {
        return array_values(array_filter($this->catalog->recipients(), fn (string $address): bool => !$this->audience->isDemoAddress($address) && !$this->audience->isTrashedAddress($address)));
    }

    /**
     * @param list<string> $addresses
     *
     * @return int the number of test mails queued
     */
    public function send(string $id, string $locale, array $addresses, string $actor, mixed $nameVariant = 'sample'): int
    {
        if ($this->holds->recoveryHeld()) {
            throw new Rejected(Rejection::StateConflict, violations: [['field' => 'status', 'code' => 'newsletter_recovery']]);
        }

        $name = $this->sampleName($nameVariant);
        $campaign = $this->campaigns->byId($id) ?? throw new Rejected(Rejection::InvalidRequest);
        $brand = $this->siteBrand();
        $allowed = array_map(strtolower(...), $this->recipients());
        $addresses = array_values(array_unique(array_map(strtolower(...), $addresses)));

        if ([] === $addresses || \count($addresses) > self::MAX_RECIPIENTS || [] !== array_diff($addresses, $allowed) || !\in_array($locale, $brand->locales, true)) {
            throw new Rejected(Rejection::Validation, violations: [['field' => 'recipients', 'code' => 'invalid']]);
        }
        $version = $campaign->content()[$locale] ?? $campaign->content()[$brand->defaultLocale] ?? throw new Rejected(Rejection::Validation, violations: [['field' => 'content.' . $brand->defaultLocale, 'code' => 'required']]);
        $this->budgets->admitTest($actor, \count($addresses));
        $now = $this->clock->now();
        $prefix = self::recordPrefix($campaign->id, $now);

        $this->transaction->runWriting(function () use ($addresses, $locale, $brand, $version, $campaign, $name, $now, $prefix): void {
            foreach ($addresses as $address) {
                $this->mails->dispatch($this->request($prefix . bin2hex(random_bytes(6)), $address, $locale, $brand, $version, $name, test: true));
            }
            $campaign->markTested($now);
            $this->campaigns->save($campaign);
        });
        $this->securityLogger->info('Newsletter test mail queued.', ['event' => 'newsletter_campaign_test', 'actor' => $actor, 'campaign' => $campaign->id, 'count' => \count($addresses)]);

        return \count($addresses);
    }

    /**
     * The start of the record ids of one test send (issue 1796): `t`, the random part of the campaign id (as in the refs of
     * its recipients) and the second of `testedAt`, so the campaign view reads the outcome of exactly its last test.
     */
    public static function recordPrefix(string $campaignId, \DateTimeImmutable $testedAt): string
    {
        return 't' . substr(str_replace('-', '', $campaignId), -14) . \sprintf('%08x', $testedAt->getTimestamp());
    }

    /** @param array{subject: string, preheader: string, body: string} $version */
    private function request(string $recordId, string $address, string $locale, SiteBrand $brand, array $version, string $name, bool $test = false): NotificationRequest
    {
        return new NotificationRequest(
            'newsletter',
            $recordId,
            'admin-test',
            $address,
            $locale,
            new BrandingSnapshot($brand->siteName, $brand->defaultLocale, $brand->locales, $brand->themePrimary, $brand->themeSecondary, $brand->themeTertiary, operatorFooter: ($this->footer)($brand->locales)),
            ['markdown' => $version['body'], 'subject' => $version['subject'], 'preheader' => $version['preheader'], 'name' => $name, 'test' => $test ? CampaignMailContent::TEST : '', 'unsubscribeUrl' => $this->tokens->testUnsubscribeUrl(), 'preferencesUrl' => $this->tokens->testPreferencesUrl($locale)],
        );
    }

    private function sampleName(mixed $variant): string
    {
        return match ($variant) {
            'sample' => 'Ada Lovelace',
            'none'   => '',
            default  => throw new Rejected(Rejection::InvalidRequest),
        };
    }

    private function siteBrand(): SiteBrand
    {
        return ($this->brand)() ?? throw new \LogicException('The site settings row is missing; run the seed.');
    }
}
