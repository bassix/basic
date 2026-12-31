<?php

declare(strict_types=1);

namespace App\Tests\Unit\Mail;

use App\Core\Mail\Application\MailAccounts;
use App\Core\Mail\Application\MailPreviews;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Mail\Infrastructure\Mime\MailMessageBuilder;
use App\Core\Mail\Infrastructure\Mime\SyntheticContactReplyExample;
use App\Core\Mail\Infrastructure\Mime\SyntheticMailPreviews;
use App\Core\Media\Application\MediaReferences;
use App\Core\Newsletter\Application\CampaignMailContent;
use App\Core\Newsletter\Application\CampaignRecipients;
use App\Core\Newsletter\Application\CampaignRenderer;
use App\Core\Newsletter\Application\Campaigns;
use App\Core\Shared\Application\BrandingSnapshot;
use App\Core\Shared\Application\FieldSealer;
use App\Core\Shared\Application\MailMarkdownRenderer;
use App\Core\Shared\Application\NotificationRequest;
use App\Core\Site\Application\OperatorMailFooter;
use App\Core\Site\Application\SiteBrand;
use App\Core\Site\Application\SiteBrandReader;
use App\Tests\Support\CanaryOperator;
use App\Tests\Support\MailFooterExample;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Twig\Environment;
use Twig\Loader\ChainLoader;
use Twig\Loader\FilesystemLoader;

#[Group('critical')]
final class MailPreviewsTest extends TestCase
{
    #[\Override]
    protected function setUp(): void
    {
        parent::setUp();
        gc_collect_cycles();
    }

    #[\Override]
    protected function tearDown(): void
    {
        parent::tearDown();
        // Twig environments and native DOM readers form cycles; do not retain them across mail cases.
        gc_collect_cycles();
    }

    public function testPreviewsEqualDeliveryInEveryLanguageAndUseOnlySyntheticVisitorData(): void
    {
        $sealer = self::createStub(FieldSealer::class);
        $sealer->method('seal')->willReturnCallback(static fn (string $value): string => FieldSealer::PREFIX . $value);
        $sealer->method('open')->willReturnCallback(static fn (string $value): string => substr($value, \strlen(FieldSealer::PREFIX)));
        $brand = self::createStub(SiteBrandReader::class);
        $brand->method('__invoke')->willReturn(new SiteBrand('Example Studio', 'en', MailPreviews::LOCALES, null, null, null));
        $footer = self::createStub(OperatorMailFooter::class);
        $footer->method('__invoke')->willReturn(MailFooterExample::snapshot());
        $root = \dirname(__DIR__, 3);
        $loader = new FilesystemLoader($root . '/templates/core');
        $markdown = self::createStub(MailMarkdownRenderer::class);
        $markdown->method('htmlDocuments')->willReturn(['ids' => [], 'unread' => false]);
        $markdown->method('toSafeHtml')->willReturn('<h1>Example newsletter</h1><p>This is a synthetic campaign preview.</p>');
        $campaigns = self::createMock(Campaigns::class);
        $campaigns->expects(self::never())->method('byId');
        $recipients = self::createMock(CampaignRecipients::class);
        $recipients->expects(self::never())->method('byRef');
        $newsletter = new CampaignMailContent($campaigns, $recipients, new CampaignRenderer($markdown, 'https://example.invalid', self::createStub(MediaReferences::class)));
        $builder = new MailMessageBuilder(new Environment($loader, ['autoescape' => 'name', 'strict_variables' => true]), $sealer, 'https://example.invalid', bulkContent: $newsletter);
        $accounts = self::createStub(MailAccounts::class);
        $accounts->method('current')->willReturn(null);
        $previews = new SyntheticMailPreviews($builder, $brand, $footer, $sealer, $accounts);

        foreach (MailPreviews::LOCALES as $locale) {
            foreach (MailPreviews::TEMPLATES as $template) {
                $preview = $previews->render($template, $locale);
                self::assertNotNull($preview);

                if ('contact-assignment' === $template && \in_array($locale, ['nl', 'pl'], true)) {
                    [$request, $open, $old] = 'nl' === $locale
                        ? ['contactaanvraag', 'Aanvraag openen', 'contactverzoek']
                        : ['zapytanie kontaktowe', 'Otwórz zapytanie', 'zgłoszenie'];
                    self::assertStringContainsString($request, $preview['subject']);

                    foreach ([$preview['html'], $preview['text']] as $body) {
                        self::assertStringContainsString($request, $body);
                        self::assertStringContainsString($open, $body);
                        self::assertStringNotContainsString($old, $body);
                    }
                }

                self::assertStringContainsString('<html lang="' . $locale . '">', $preview['html']);
                self::assertStringNotContainsString('<script', $preview['html']);
                self::assertStringNotContainsString('sealed:', $preview['html'] . $preview['text']);
                self::assertStringContainsString('Example Studio GmbH', $preview['html']);
                $document = \Dom\HTMLDocument::createFromString($preview['html']);
                $fallback = null;

                if (\in_array(
                    $template,
                    [
                        'invitation',
                        'password-reset',
                        'contact-assignment',
                        'newsletter_confirm',
                        'account-confirm',
                        'account-email-change',
                        'account-exists',
                    ],
                    true
                )) {
                    $fallback = $document->querySelector('.mail-note a');
                    self::assertInstanceOf(\Dom\Element::class, $fallback);
                    self::assertSame(1, substr_count((string) $document->body?->textContent, (string) $fallback->getAttribute('href')));
                    self::assertStringContainsString(trim((string) $document->querySelector('.mail-button a')?->textContent) . ': ' . $fallback->getAttribute('href'), $preview['text']);
                }

                if ('account-closed' === $template) {
                    $contact = MailFooterExample::snapshot()->view($locale)['links']['contactForm'] ?? null;
                    self::assertIsString($contact);
                    self::assertSame($contact, $document->querySelector('.mail-button a')?->getAttribute('href'));
                    self::assertStringContainsString($contact, $preview['text']);
                }

                if ('account-confirm' === $template) {
                    $withoutLink = [
                        'en' => 'no account becomes usable without the link.',
                        'de' => 'ohne den Link wird kein Konto nutzbar.',
                        'pl' => 'bez linku żadne konto nie zostanie aktywowane.',
                        'fr' => 'aucun compte ne devient utilisable sans le lien.',
                        'es' => 'ninguna cuenta se puede usar sin el enlace.',
                        'nl' => 'zonder de link wordt geen account bruikbaar.',
                        'it' => 'senza usare il link non sarà possibile accedere all’account.',
                    ][$locale];
                    self::assertStringContainsString($withoutLink, $preview['text']);
                    self::assertStringContainsString($withoutLink, (string) $document->body?->textContent);
                }

                if ('newsletter' === $template) {
                    self::assertCount(0, $document->querySelectorAll('.mail-content > h1'));
                    self::assertSame('Example newsletter', $document->querySelector('.mail-prose h1')?->textContent);
                    self::assertStringContainsString('/newsletter/unsubscribe/', (string) $document->querySelector('.mail-footer > p a')?->getAttribute('href'));
                }

                if ('en' === $locale) {
                    $heading = \in_array($template, ['contact-reply', 'newsletter'], true) ? '' : (string) $document->querySelector('.mail-heading')?->textContent;
                    $salutation = \in_array($template, ['contact-reply', 'newsletter'], true) ? '' : ('staff' === match ($template) {
                        'contact-operator', 'comment-notification' => 'operator',
                        'contact-confirmation',
                        'newsletter_confirm'      => 'visitor',
                        'password-reset-requests' => 'system',
                        'account-confirm',
                        'account-exists',
                        'account-exists-staff',
                        'account-closed' => 'customer',
                        default          => 'staff'
                    } ? 'Hello Alex Example,' : 'Hello,');
                    $start = implode("\n\n", array_filter([$heading, $salutation], static fn (string $part): bool => '' !== $part));
                    self::assertStringStartsNotWith('Example Studio', $preview['text']); // the site name is no first line (#1495)

                    if ('' !== $start) {
                        self::assertStringStartsWith($start . "\n\n", $preview['text']);
                    }

                    self::assertStringNotContainsString("\n\n\n", $preview['text']);
                    self::assertDoesNotMatchRegularExpression('/[^\n]\nThis message was sent automatically/', $preview['text'], 'A paragraph of its own.');
                    self::assertStringContainsString("\n\n--\n", $preview['text']);
                    $groups = explode("\n\n", explode("\n--\n", $preview['text'])[1]);

                    if ('newsletter' === $template) {
                        self::assertStringContainsString('Unsubscribe: https://example.invalid/', array_shift($groups));
                    }
                    self::assertCount(4, $groups);
                    self::assertStringStartsWith('Example Studio GmbH', $groups[0]);
                    self::assertStringStartsWith("Contact\n", $groups[1]);
                    self::assertStringStartsWith("Legal\n", $groups[2]);
                    self::assertStringStartsWith('Registered office:', $groups[3]);
                }

                if ('contact-reply' === $template) {
                    self::assertStringContainsString('<blockquote', $preview['html']);
                    $unsafe = new NotificationRequest($template, 'test', 'visitor', 'recipient@example.invalid', $locale, new BrandingSnapshot('Example Studio', 'en', MailPreviews::LOCALES, operatorFooter: MailFooterExample::snapshot()), ['subject' => 'Re: Sample enquiry', 'message' => '> <script>alert(917)</script>']);
                    $unsafePreview = $builder->render($unsafe);
                    $closed = $builder->render($unsafe, ['replyMode' => 'closed']);
                    $notice = [
                        'en' => 'This mailbox is not monitored.',
                        'de' => 'Dieses Postfach wird nicht betreut.',
                        'pl' => 'Proszę skorzystać z publicznych danych kontaktowych poniżej.',
                        'fr' => 'Cette boîte mail n’est pas surveillée.',
                        'es' => 'Este buzón no se supervisa.',
                        'nl' => 'Deze mailbox wordt niet bewaakt.',
                        'it' => 'Utilizzi i contatti pubblici qui sotto.',
                    ][$locale];

                    foreach (['text', 'html'] as $format) {
                        self::assertStringContainsString($notice, $closed[$format]);
                        self::assertStringNotContainsString($notice, $unsafePreview[$format]);
                    }
                    self::assertStringContainsString('&lt;script&gt;alert(917)&lt;/script&gt;', $unsafePreview['html']);
                    self::assertStringContainsString('> <script>alert(917)</script>', $unsafePreview['text']);
                }

                foreach (MailFooterExample::INTERNAL as $secret) {
                    foreach (CanaryOperator::variants($secret) as $variant) {
                        self::assertStringNotContainsString($variant, implode('', $preview));
                    }
                }
                $fields = match ($template) {
                    'account-invitation' => [
                        'link'      => $sealer->seal('https://example.invalid/admin/invitation?token=synthetic-preview'),
                        'expiresAt' => '03.01.2031 12:00',
                    ],
                    'account-reactivated', 'staff-access-granted' => [
                        'link' => $sealer->seal('https://example.invalid/admin/login'),
                    ],
                    'account-email-change' => [
                        'link'      => $sealer->seal('https://example.invalid/admin/email?token=synthetic-preview'),
                        'expiresAt' => '03.01.2031 12:00',
                    ],
                    'account-email-changed'             => ['date' => '01.01.2031 12:00'],
                    'account-confirm', 'account-exists' => [
                        'link' => $sealer->seal(
                            'https://example.invalid'
                            . \App\Core\Shared\Application\AccountRoutes::path(
                                $locale,
                                'account-confirm' === $template ? 'confirm' : 'sign-in'
                            )
                            . ('account-confirm' === $template ? '?token=synthetic-preview' : '')
                        ),
                        'expiresAt' => '01.01.2031 12:00',
                    ],
                    'account-exists-staff' => [],
                    'contact-operator'     => [
                        'name'    => 'Alex Example',
                        'email'   => 'visitor@example.invalid',
                        'subject' => 'Sample enquiry',
                        'message' => 'This is a synthetic preview of a contact request.',
                    ],

                    'password-reset-requests' => ['account' => 'staff@example.invalid'],
                    'newsletter'              => [
                        'subject'        => 'Example newsletter',
                        'markdown'       => "# Example newsletter\n\nThis is a synthetic campaign preview.",
                        'unsubscribeUrl' => 'https://example.invalid/' . $locale . '/newsletter/unsubscribe/syntheticpreview0000',
                    ],

                    'contact-reply' => SyntheticContactReplyExample::forLocale($locale),
                    'invitation',
                    'password-reset' => [
                        'link' => $sealer->seal('https://example.invalid/admin/' . (
                            'invitation' === $template ? 'invitation' : 'reset-password'
                        ) . '?token=synthetic-preview'),

                        'expiresAt' => '2031-01-01 12:00 UTC',
                    ],

                    'comment-notification' => [
                        'post'    => 'Example post',
                        'name'    => 'Alex Example',
                        'message' => 'This is a synthetic comment awaiting moderation.',
                        'path'    => '/admin/comments/01934f00-0000-7000-8000-000000000001',
                    ],
                    'contact-assignment' => [
                        'link'    => $sealer->seal('https://example.invalid/admin/contact/requests/synthetic-preview'),
                        'name'    => 'Alex Example',
                        'subject' => 'Sample enquiry',
                    ],

                    'newsletter_confirm' => ['link' => $sealer->seal('https://example.invalid/' . $locale . '/newsletter/confirm/syntheticpreview0000')],

                    default => [],
                };
                $role = match ($template) {
                    'contact-operator', 'comment-notification' => 'operator',
                    'contact-confirmation',
                    'contact-reply',
                    'newsletter_confirm',
                    'newsletter'              => 'visitor',
                    'password-reset-requests' => 'system',
                    'account-confirm',
                    'account-exists',
                    'account-exists-staff',
                    'account-closed' => 'customer',
                    default          => 'staff'
                };

                if ('staff' === $role) {
                    $fields['recipientName'] = 'Alex Example';
                    self::assertStringContainsString('Alex Example', $preview['html']);
                    self::assertStringContainsString('Alex Example', $preview['text']);
                }
                $request = new NotificationRequest($template, 'preview', $role, 'recipient@example.invalid', $locale, new BrandingSnapshot('Example Studio', 'en', MailPreviews::LOCALES, operatorFooter: MailFooterExample::snapshot()), $fields);

                if ('en' === $locale) {
                    $signed = $builder->render($request, ['signature' => ['en' => 'Preview signature']]);
                    $notice = 'visitor' === $role ? "You can reply to this message directly.\n\n" : '';
                    self::assertStringContainsString("Preview signature\n\n" . $notice . "--\n", $signed['text']);
                }

                $intent = MailIntent::queue($template, 'preview', $role, $request->address, ['request' => $request->toArray(), 'sender' => ['from' => 'sender@example.invalid']], new \DateTimeImmutable('2031-01-01'));
                $email = $builder->build($intent)->email;
                self::assertSame(['subject' => $email->getSubject(), 'html' => $email->getHtmlBody(), 'text' => $email->getTextBody()], $preview);

                if ('account-email-changed' === $template) {
                    self::assertCount(0, $document->querySelectorAll('.mail-button a'));
                    self::assertStringNotContainsString('recipient@example.invalid', $preview['text'] . $preview['html']);
                }

                if (\in_array($template, ['password-changed', 'account-email-changed'], true)) {
                    $customer = new NotificationRequest(
                        $template,
                        'preview',
                        'customer',
                        $request->address,
                        $locale,
                        $request->branding,
                        $fields + ['customerOnly' => '1'],
                    );
                    $word = match ($locale) {
                        'de'    => 'Administrator',
                        'pl'    => 'administratorem',
                        'fr'    => 'administrateur',
                        'es'    => 'administrador',
                        'it'    => 'amministratore',
                        'nl'    => 'beheerder',
                        default => 'administrator',
                    };
                    $rendered = $builder->render($customer);
                    self::assertStringNotContainsString($word, $rendered['text'] . $rendered['html']);
                    self::assertStringContainsString('Example Studio', $rendered['text']);
                }

                self::assertStringContainsString('src="https://example.invalid/assets/brand/mail/logo.png?v=1"', $preview['html']);
                self::assertStringContainsString('href="' . MailFooterExample::snapshot()->view($locale)['links']['contactForm'] . '"', $preview['html']);
                self::assertStringContainsString(MailFooterExample::snapshot()->view($locale)['links']['contactForm'], $preview['text']);
                $directory = getenv('MAIL_SAMPLES_DIR');

                if (false !== $directory && '' !== $directory) {
                    foreach (['html' => $preview['html'], 'txt' => $preview['text']] as $format => $body) {
                        self::assertNotFalse(file_put_contents($directory . '/' . $template . '.' . $locale . '.' . $format, $body));
                    }
                }
                unset($document, $fallback);
                gc_collect_cycles();
            }

            foreach (MailPreviews::VARIANTS as $name => $template) {
                $variant = $previews->render($name, $locale);
                $usual = $previews->render($template, $locale);
                self::assertNotNull($variant);
                self::assertNotNull($usual);

                foreach (['text', 'html'] as $format) {
                    self::assertStringContainsString('customer@', str_replace('<wbr>', '', $variant[$format]));
                    self::assertStringContainsString('staff@', str_replace('<wbr>', '', $usual[$format]));
                }
                self::assertSame($usual['subject'], $variant['subject']);
            }
        }
        $overrides = new ChainLoader([new FilesystemLoader($root . '/tests/Fixtures/templates/project'), $loader]);
        $project = new SyntheticMailPreviews(new MailMessageBuilder(new Environment($overrides), $sealer), $brand, $footer, $sealer, $accounts);
        self::assertStringContainsString('project-footer-override', $project->render('invitation', 'en')['html'] ?? '');
    }

    public function testLeavesDelegateAllStylingToPartials(): void
    {
        $leaves = glob(\dirname(__DIR__, 3) . '/templates/core/mail/*/*.*.html.twig');
        self::assertIsArray($leaves);
        self::assertCount(\count(MailPreviews::TEMPLATES) * \count(MailPreviews::LOCALES), $leaves);

        foreach ($leaves as $leaf) {
            self::assertDoesNotMatchRegularExpression('/style\s*=/i', (string) file_get_contents($leaf), basename($leaf));
        }
    }

    public function testMissingBrandReturnsNoPreviewWithoutReadingFooterOrSealingFields(): void
    {
        $brand = self::createMock(SiteBrandReader::class);
        $brand->expects(self::once())->method('__invoke')->willReturn(null);
        $footer = self::createMock(OperatorMailFooter::class);
        $footer->expects(self::never())->method('__invoke');
        $sealer = self::createMock(FieldSealer::class);
        $sealer->expects(self::never())->method('seal');
        $sealer->expects(self::never())->method('open');
        $builder = new MailMessageBuilder(new Environment(new FilesystemLoader()), $sealer);
        $accounts = self::createMock(MailAccounts::class);
        $accounts->expects(self::never())->method('current');

        self::assertNull(new SyntheticMailPreviews($builder, $brand, $footer, $sealer, $accounts)->render('invitation', 'en'));
    }

    public function testUnknownTemplatesAndLocalesAreRejectedBeforeReadingOperatorOrOpeningFields(): void
    {
        $brand = self::createMock(SiteBrandReader::class);
        $brand->expects(self::never())->method('__invoke');
        $sealer = self::createMock(FieldSealer::class);
        $sealer->expects(self::never())->method('seal');
        $sealer->expects(self::never())->method('open');
        $footer = self::createMock(OperatorMailFooter::class);
        $footer->expects(self::never())->method('__invoke');
        $builder = new MailMessageBuilder(new Environment(new FilesystemLoader()), $sealer);
        $accounts = self::createMock(MailAccounts::class);
        $accounts->expects(self::never())->method('current');
        $previews = new SyntheticMailPreviews($builder, $brand, $footer, $sealer, $accounts);

        foreach ([['../../base', 'en'], ['not-an-occasion', 'en'], ['invitation', 'EN'], ['invitation', '../../en']] as [$template, $locale]) {
            self::assertNull($previews->render($template, $locale));
        }
    }
}
