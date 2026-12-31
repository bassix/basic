<?php

declare(strict_types=1);

namespace App\Tests\Unit\Mail;

use App\Core\Mail\Domain\MailIntent;
use App\Core\Mail\Infrastructure\Mime\MailMessageBuilder;
use App\Core\Mail\Infrastructure\Mime\MailTokensInvalid;
use App\Core\Shared\Application\BrandingSnapshot;
use App\Core\Shared\Application\FieldSealer;
use App\Core\Shared\Application\NotificationRequest;
use App\Core\Shared\Application\OperatorFooterSnapshot;
use App\Core\Site\Domain\Settings;
use App\Tests\Support\CanaryOperator;
use App\Tests\Support\MailFooterExample;
use App\Tests\Support\OperatorEdit;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Symfony\Component\Mime\Email;
use Twig\Environment;
use Twig\Loader\ArrayLoader;
use Twig\Loader\ChainLoader;
use Twig\Loader\FilesystemLoader;

#[Group('critical')]
final class OperatorMailFooterTemplatesTest extends TestCase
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

    public function testClosedAccountWithoutContactLinkHasOnlyOneBlankLineBetweenParagraphsInEveryLanguage(): void
    {
        foreach (Settings::LOCALES as $locale) {
            $mail = $this->render('account-closed', $locale, null, requestFields: []);
            $text = (string) $mail->getTextBody();
            self::assertNotSame('', trim($text), $locale);
            self::assertStringNotContainsString("\n\n\n", $text, $locale);
            self::assertStringContainsString("\n\n", $text, $locale);
        }
    }

    /** @return iterable<string, array{string, string, bool}> */
    public static function templates(): iterable
    {
        foreach (['contact-confirmation', 'contact-operator', 'contact-reply', 'invitation', 'contact-assignment', 'password-changed', 'password-reset-notice', 'password-reset-requests', 'password-reset'] as $occasion) {
            foreach (Settings::LOCALES as $locale) {
                foreach ([false, true] as $sparse) {
                    yield $occasion . '.' . $locale . ($sparse ? '.sparse' : '.full') => [$occasion, $locale, $sparse];
                }
            }
        }
    }

    #[DataProvider('templates')]
    public function testEveryMailEndsWithThePublicOperatorInBothParts(string $occasion, string $locale, bool $sparse): void
    {
        $footer = MailFooterExample::snapshot($sparse);
        $email = $this->render($occasion, $locale, $footer);
        $html = (string) $email->getHtmlBody();
        $text = (string) $email->getTextBody();
        $tail = substr($text, (int) strrpos($text, "\n--\n") + 4);

        self::assertStringContainsString('<html lang="' . $locale . '">', $html);
        self::assertSame(strip_tags($text), $text);
        self::assertStringContainsString("\n\n", trim($tail), 'Footer groups are separated by a blank line.');

        foreach ($footer->lines[$locale] as $line) {
            self::assertStringContainsString($line, $html);
            self::assertStringContainsString($line, $tail);
        }

        foreach ($footer->details as $value) {
            self::assertStringContainsString(htmlspecialchars($value, \ENT_QUOTES), $html);
            self::assertStringContainsString($value, $tail);
        }

        foreach ($footer->view($locale)['links'] as $url) {
            self::assertStringContainsString($url, $tail);
            self::assertStringContainsString('href="' . htmlspecialchars($url, \ENT_QUOTES) . '"', $html);
        }

        foreach ($footer->view($locale)['contacts'] as $contact) {
            self::assertStringContainsString('href="' . htmlspecialchars($contact['href'], \ENT_QUOTES) . '"', $html);
            self::assertStringContainsString(htmlspecialchars($contact['value'], \ENT_QUOTES), strip_tags($html));
            self::assertStringContainsString($contact['value'], $tail);
        }

        $document = \Dom\HTMLDocument::createFromString($html);
        $cell = $document->querySelector('.mail-frame > tbody > tr:last-child > td');
        self::assertInstanceOf(\Dom\Element::class, $cell);
        self::assertCount(\count($footer->view($locale)['contacts']) + \count($footer->view($locale)['links']), $cell->querySelectorAll('[href]'));
        self::assertCount(3, $cell->querySelectorAll('.footer-column'));

        foreach ($document->querySelectorAll('[href]') as $link) {
            $href = $link->getAttribute('href');
            self::assertIsString($href);

            // Invitation and reset action links belong to the body, independently of the public footer.
            if (\in_array($occasion, ['invitation', 'contact-assignment', 'password-reset'], true) && 'https://example.org/token' === $href) {
                self::assertFalse($cell->contains($link));

                continue;
            }
            self::assertTrue($cell->contains($link));
            self::assertMatchesRegularExpression('/^(mailto:|tel:|https:)/', $href);
        }

        foreach ([...MailFooterExample::INTERNAL, 'private-hosting-canary', 'private-fax-canary', 'private-dpo@example.invalid', 'private-representative@example.invalid'] as $internal) {
            foreach (CanaryOperator::variants($internal) as $variant) {
                self::assertStringNotContainsString($variant, $html . $text);
            }
        }

        if ($sparse) {
            foreach (['Register court:', 'Registration number:', 'VAT ID:', 'Authorised representatives:'] as $unset) {
                self::assertStringNotContainsString($unset, $tail);
            }
            // Check link targets: the Dutch seat label "Statutaire zetel:" contains "tel:".
            self::assertCount(0, \Dom\HTMLDocument::createFromString($html)->querySelectorAll('[href^="mailto:"], [href^="tel:"]'));
            self::assertStringNotContainsString('Second floor', $tail);
            self::assertDoesNotMatchRegularExpression('/<br>\s*<\/td>/', $html, 'No empty trailing footer line.');
        } else {
            foreach (['Alex Example', 'Example District Court', 'HRB EXAMPLE', 'DE-EXAMPLE-VAT'] as $required) {
                self::assertStringContainsString($required, $html);
                self::assertStringContainsString($required, $tail);
            }
            $phone = ['de' => 'Telefon', 'en' => 'Phone', 'es' => 'Teléfono', 'fr' => 'Téléphone', 'it' => 'Telefono', 'nl' => 'Telefoon', 'pl' => 'Telefon'][$locale];
            self::assertStringContainsString($phone . ': +49 221 4710100', $tail);

            self::assertStringContainsString('href="https://wa.me/491715550102"', $html);
        }
    }

    public function testConfirmationUsesOnlyConfiguredLinksAndNeverEchoesAttackerFields(): void
    {
        $fields = [
            'name'    => 'attacker-name-723 <script>alert(723)</script>',
            'email'   => 'attacker-email-723@evil.invalid',
            'subject' => 'attacker-subject-723 https://evil.invalid/subject',
            'message' => "attacker-message-723 https://evil.invalid/body\r\nBcc: victim@evil.invalid",
        ];
        $footer = MailFooterExample::snapshot();

        foreach (Settings::LOCALES as $locale) {
            $email = $this->render('contact-confirmation', $locale, $footer, requestFields: $fields);
            $html = (string) $email->getHtmlBody();
            $text = (string) $email->getTextBody();

            foreach (['attacker-name-723', 'attacker-email-723', 'attacker-subject-723', 'attacker-message-723', 'evil.invalid', 'Bcc:'] as $marker) {
                foreach (CanaryOperator::variants($marker) as $variant) {
                    self::assertStringNotContainsString($variant, $html . $text);
                }
            }
            $view = $footer->view($locale);
            $expected = [...array_values($view['links']), ...array_column($view['contacts'], 'href')];
            $document = \Dom\HTMLDocument::createFromString($html);
            self::assertCount(0, $document->querySelectorAll('.mail-header a, .mail-header [href], .mail-content a, .mail-content [href]'));
            $actual = [];

            foreach ($document->querySelectorAll('[href]') as $link) {
                $actual[] = $link->getAttribute('href');
            }
            self::assertEqualsCanonicalizing($expected, $actual);
            self::assertStringContainsString('src="https://example.com/assets/brand/mail/logo.png?v=1"', $html);

            preg_match_all('~https://[^\s]+~', $text, $matches);
            self::assertEqualsCanonicalizing([...array_values($view['links']), $view['contacts']['website']['value']], $matches[0]);
            self::assertSame([], $email->getAttachments());
        }
    }

    public function testContactWrappingPreservesPhoneNumbersAndOnlyBreaksEmailAtSeparators(): void
    {
        $html = (string) $this->render('contact-confirmation', 'en', MailFooterExample::snapshot())->getHtmlBody();
        self::assertStringContainsString('public@<wbr>example.<wbr>com', $html);
        self::assertStringNotContainsString('overflow-wrap:anywhere', substr($html, (int) strpos($html, 'class="mail-footer"')));
        $document = \Dom\HTMLDocument::createFromString($html);

        foreach ($document->querySelectorAll('[href^="tel:"], [href^="https://wa.me/"]') as $phone) {
            $style = $phone->getAttribute('style');
            self::assertIsString($style);
            self::assertStringContainsString('white-space:nowrap', $style);
            self::assertCount(0, $phone->querySelectorAll('wbr'));
        }
        self::assertSame('680', $document->querySelector('.mail-frame')?->getAttribute('width'));
    }

    public function testOldPayloadStillBuildsWithOnlyTheSiteNameInTheFooter(): void
    {
        $email = $this->render('contact-confirmation', 'en', null);

        self::assertStringEndsWith("--\nExample Site", trim((string) $email->getTextBody()));
        self::assertStringContainsString('Example Site', (string) $email->getHtmlBody());
        self::assertStringNotContainsString('Example Studio GmbH', (string) $email->getHtmlBody());
    }

    public function testVersionOneQueuedFooterStillBuildsInBothParts(): void
    {
        $email = $this->render('invitation', 'en', MailFooterExample::snapshot(), legacyFooter: true);
        $html = (string) $email->getHtmlBody();
        $text = (string) $email->getTextBody();
        self::assertStringContainsString('Example Studio GmbH', $html);
        self::assertStringContainsString('Example Studio GmbH', $text);
        self::assertStringContainsString('public@example.com', $html . $text);
        self::assertStringNotContainsString('VAT ID:', $html . $text);
        self::assertStringNotContainsString('/en/legal-notice', $html . $text);
    }

    public function testLayoutUsesFixedEmailTokensAndRetainsALogoAndAccessibleAction(): void
    {
        $root = \dirname(__DIR__, 4);
        $tokens = json_decode((string) file_get_contents($root . '/design/tokens.email.json'), true, flags: \JSON_THROW_ON_ERROR);
        $email = $this->render('invitation', 'en', MailFooterExample::snapshot());
        $html = (string) $email->getHtmlBody();
        self::assertStringContainsString('max-width:' . $tokens['width'] . 'px', $html);

        foreach (['background', 'surface-container-lowest', 'on-surface', 'on-surface-variant', 'primary', 'on-primary'] as $role) {
            self::assertStringContainsString($tokens['colors'][$role], $html);
        }
        self::assertStringContainsString('name="supported-color-schemes" content="light dark"', $html);
        self::assertSame(1, substr_count($html, '@media (prefers-color-scheme: dark)'));

        foreach (['', '[data-ogsc] ', '[data-ogsb] '] as $prefix) {
            self::assertStringContainsString($prefix . '.mail-background { background: ' . $tokens['colorsDark']['background'] . ' !important;', $html);
        }
        self::assertStringContainsString('overflow-wrap:anywhere', $html);
        self::assertStringContainsString('@media (max-width: 620px)', $html);
        self::assertStringContainsString('@media (max-width: 679px)', $html);
        self::assertStringContainsString('padding:12px 24px', $html);
        self::assertStringNotContainsString('var(--', $html);
        self::assertStringNotContainsString('@import', $html);

        $twig = new Environment(new FilesystemLoader($root . '/backend/templates/core'), ['autoescape' => 'name']);
        $header = $twig->render('mail/_partials/header.html.twig', ['mail' => ['colors' => ['on_surface' => '#201b14', 'surface_container_lowest' => '#ffffff'], 'fontFamily' => 'Arial, sans-serif', 'logoHeight' => 48, 'radius' => 8], 'branding' => ['siteName' => 'Example', 'logoUrl' => 'https://example.com/media/logo-v1.png']]);
        self::assertStringContainsString('src="https://example.com/media/logo-v1.png"', $header);
        self::assertStringContainsString('alt="Example"', $header);
        self::assertStringContainsString('max-width:100%', $header);
        self::assertStringNotContainsString('<span', $header);
        self::assertStringNotContainsString('border-top:', $header);
        $document = \Dom\HTMLDocument::createFromString($html);
        self::assertCount(1, $document->querySelectorAll('h1'));
        $heading = $document->querySelector('h1');
        self::assertInstanceOf(\Dom\Element::class, $heading);
        $headingText = $heading->textContent;
        self::assertIsString($headingText);
        self::assertSame('You are invited to Example Site', $headingText);
    }

    public function testProjectLeavesOverrideCoreBeforeAndAfterTheMove(): void
    {
        foreach (['mail/', 'mail/contact/'] as $path) {
            $email = $this->render('contact-confirmation', 'de', null, [
                $path . 'contact-confirmation.de.txt.twig'  => '{% block subject %}Project subject{% endblock %}{% block content %}Project text{% endblock %}',
                $path . 'contact-confirmation.de.html.twig' => '<p>Project HTML</p>',
            ]);
            self::assertSame('Project subject', $email->getSubject());
            self::assertStringContainsString('Project text', (string) $email->getTextBody());
            self::assertStringContainsString('Project HTML', (string) $email->getHtmlBody());
        }
    }

    public function testHeadingDropsOnlyATrailingSiteNameAndTheLinkShowsOnce(): void
    {
        $subject = fn (string $occasion): string => (string) \Dom\HTMLDocument::createFromString((string) $this->render($occasion, 'en', null)->getHtmlBody())->querySelector('h1')?->textContent;
        self::assertSame('Reset your password', $subject('password-reset'));
        $mid = $this->render('contact-confirmation', 'en', null, ['mail/contact-confirmation.en.txt.twig' => "{% extends 'mail/base.txt.twig' %}{% block subject %}Example Site welcomes you – Example Site{% endblock %}{% block content %}x{% endblock %}"]);
        self::assertSame('Example Site welcomes you', (string) \Dom\HTMLDocument::createFromString((string) $mid->getHtmlBody())->querySelector('h1')?->textContent);

        foreach (['contact-reply'] as $occasion) {
            $document = \Dom\HTMLDocument::createFromString((string) $this->render($occasion, 'en', null, [], false, ['message' => 'Reply text', 'subject' => 'Hello'])->getHtmlBody());
            self::assertCount(0, $document->querySelectorAll('h1'), $occasion);
        }
        $reset = \Dom\HTMLDocument::createFromString((string) $this->render('password-reset', 'en', null)->getHtmlBody());
        self::assertSame(1, substr_count((string) $reset->body?->textContent, 'https://example.org/token'));
    }

    public function testBrandTokensReachTheLayoutAndTheContactReply(): void
    {
        $tokens = json_decode((string) file_get_contents(\dirname(__DIR__, 4) . '/design/tokens.email.json'), true, flags: \JSON_THROW_ON_ERROR);
        $brand = ['background' => '#f9fafb', 'surface' => '#f1f3f5', 'surface-container-lowest' => '#fefefe', 'on-surface' => '#102030', 'on-surface-variant' => '#405060', 'primary' => '#4b607a', 'on-primary' => '#fdfdfd', 'outline-variant' => '#a1b2c3'];
        $tokens['colors'] = $brand + $tokens['colors'];
        $tokens['fontFamily'] = 'Georgia, serif';
        $tokens['radius'] = 3;
        $file = tempnam(sys_get_temp_dir(), 'tokens-email-');
        file_put_contents($file, json_encode($tokens, \JSON_THROW_ON_ERROR));

        try {
            foreach (['invitation', 'contact-reply'] as $occasion) {
                $html = (string) $this->render($occasion, 'en', MailFooterExample::snapshot(), tokensFile: $file)->getHtmlBody();

                foreach ($brand as $role => $colour) {
                    // Primary colours belong to the action; the contact reply only uses neutral text links.
                    if ('contact-reply' !== $occasion || !\in_array($role, ['primary', 'on-primary'], true)) {
                        self::assertStringContainsString($colour, $html, $occasion . ': ' . $role);
                    }
                }
                self::assertStringContainsString('font-family:Georgia, serif', $html);
                self::assertStringContainsString('border-radius:3px', $html);
                self::assertDoesNotMatchRegularExpression('~<style>[^<]*(&#|&amp;|font-family)~', $html, 'The raw-text style block holds no entity and no font token.');
                self::assertStringContainsString('a { color: #102030 !important; text-decoration: underline !important; }', $html, 'The embedded style takes the text token.');

                foreach (['#faf8f5', '#201b14', '#4f4539', '#cac9c6', '#9a4600'] as $starter) {
                    self::assertStringNotContainsString($starter, $html, $occasion . ': starter colour ' . $starter . ' left in the mail');
                }
            }
        } finally {
            unlink($file);
        }
    }

    public function testAnInvalidTokenFileFailsTheMailInsteadOfRenderingUnchecked(): void
    {
        $file = tempnam(sys_get_temp_dir(), 'tokens-email-');
        file_put_contents($file, '{"colors":{"primary":"red\"><script>"},"fontFamily":"Arial","width":680,"radius":8}');

        try {
            $this->expectException(MailTokensInvalid::class);
            $this->render('invitation', 'en', MailFooterExample::snapshot(), tokensFile: $file);
        } finally {
            unlink($file);
        }
    }

    public function testExistingAndExplicitHeadingsDoNotGainADuplicate(): void
    {
        foreach ([
            '{% block content %}<h1>Existing heading</h1>{% endblock %}',
            '{% block heading %}<h1>Custom heading</h1>{% endblock %}{% block content %}<p>Body</p>{% endblock %}',
        ] as $blocks) {
            $email = $this->render('contact-confirmation', 'en', null, ['mail/contact-confirmation.en.html.twig' => "{% extends 'mail/base.html.twig' %}" . $blocks]);
            self::assertCount(1, \Dom\HTMLDocument::createFromString((string) $email->getHtmlBody())->querySelectorAll('h1'));
        }
    }

    /**
     * Drift guard: build.test.mjs runs the same cases against email-rules.mjs, so the build and the runtime judge every
     * token set alike (trailing newline, missing role, bounds, 680.0).
     *
     * @return iterable<string, array{array<string, mixed>, bool}>
     */
    public static function tokenCases(): iterable
    {
        $shared = json_decode((string) file_get_contents(\dirname(__DIR__, 4) . '/frontend/tools/tokens/email-rules.cases.json'), true, flags: \JSON_THROW_ON_ERROR);

        foreach ($shared['cases'] as $case) {
            $data = ($case['set'] ?? []) + $shared['base'];

            foreach ($case['dropColours'] ?? [] as $role) {
                unset($data['colors'][$role]);
            }

            yield $case['name'] => [$data, $case['valid']];
        }
    }

    /** @param array<string, mixed> $tokens */
    #[DataProvider('tokenCases')]
    public function testTheMailRuntimeJudgesTheSharedTokenCases(array $tokens, bool $valid): void
    {
        $file = tempnam(sys_get_temp_dir(), 'tokens-email-');
        file_put_contents($file, json_encode($tokens, \JSON_THROW_ON_ERROR|\JSON_PRESERVE_ZERO_FRACTION));

        try {
            if (!$valid) {
                $this->expectException(MailTokensInvalid::class);
            }
            $this->render('invitation', 'en', MailFooterExample::snapshot(), tokensFile: $file);
            self::assertTrue($valid);
        } finally {
            unlink($file);
        }
    }

    public function testOperatorMarkupIsEscapedInHtmlAndRemainsLiteralPlaintext(): void
    {
        $operator = MailFooterExample::operator();
        OperatorEdit::plant($operator, 'legalName', '<script>alert("footer")</script>');
        OperatorEdit::plant($operator, 'publicPhone', '+49 " onmouseover="alert(1)');
        OperatorEdit::plant($operator, 'registerCourt', '<script>alert("register")</script>');
        OperatorEdit::plant($operator, 'representatives', [['name' => '<b>Alex</b>', 'email' => 'private-person@example.invalid']]);
        $email = $this->render('contact-confirmation', 'en', MailFooterExample::snapshot(operator: $operator));
        $html = (string) $email->getHtmlBody();

        self::assertStringContainsString('&lt;script&gt;', $html);
        self::assertStringContainsString('&quot; onmouseover=&quot;', $html);
        self::assertStringNotContainsString('<script>', $html);
        self::assertStringNotContainsString('" onmouseover="', $html);
        self::assertStringContainsString($operator->legalName, (string) $email->getTextBody());
        self::assertStringContainsString('&lt;b&gt;Alex&lt;/b&gt;', $html);
        self::assertStringContainsString('<b>Alex</b>', (string) $email->getTextBody());
        self::assertStringNotContainsString('private-person@example.invalid', $html . $email->getTextBody());
    }

    public function testBuildOutsCanOverrideEitherFooterPartial(): void
    {
        $email = $this->render('contact-confirmation', 'en', MailFooterExample::snapshot(), [
            'mail/_partials/footer.html.twig' => '<tr><td>Custom HTML footer</td></tr>',
            'mail/_partials/footer.txt.twig'  => 'Custom text footer',
        ]);

        self::assertStringContainsString('Custom HTML footer', (string) $email->getHtmlBody());
        self::assertStringEndsWith('Custom text footer', trim((string) $email->getTextBody()));
    }

    public function testTheUnsubscribeLineSurvivesAFooterOverrideInBothParts(): void
    {
        $email = $this->render('contact-confirmation', 'en', MailFooterExample::snapshot(), [
            'mail/_partials/footer.html.twig'        => (string) file_get_contents(\dirname(__DIR__, 2) . '/Fixtures/templates/project/mail/_partials/footer.html.twig'),
            'mail/_partials/footer.txt.twig'         => 'Custom text footer',
            'mail/contact-confirmation.en.html.twig' => "{% extends 'mail/base.html.twig' %}{% block content %}x{% endblock %}{% block footerIntro %}<a href=\"https://example.org/unsub\">Unsubscribe</a>{% endblock %}",
            'mail/contact-confirmation.en.txt.twig'  => "{% extends 'mail/base.txt.twig' %}{% block content %}x{% endblock %}{% block footerIntro %}Unsubscribe: https://example.org/unsub{% endblock %}",
        ]);

        self::assertStringContainsString('project-footer-override', (string) $email->getHtmlBody());
        self::assertStringContainsString('href="https://example.org/unsub"', (string) $email->getHtmlBody());
        self::assertStringContainsString('Unsubscribe: https://example.org/unsub', (string) $email->getTextBody());
        self::assertLessThan(strpos((string) $email->getTextBody(), 'Custom text footer'), strpos((string) $email->getTextBody(), 'https://example.org/unsub'));
    }

    /**
     * @param array<string, string>      $overrides
     * @param array<string, string>|null $requestFields
     */
    private function render(string $occasion, string $locale, ?OperatorFooterSnapshot $footer, array $overrides = [], bool $legacyFooter = false, ?array $requestFields = null, string $tokensFile = ''): Email
    {
        $branding = new BrandingSnapshot('Example Site', 'en', Settings::LOCALES, operatorFooter: $footer);
        $fields = ['name' => 'Ada', 'email' => 'visitor@example.org', 'subject' => 'Hello', 'message' => 'A message.', 'link' => FieldSealer::PREFIX . 'https://example.org/token', 'expiresAt' => '2031-01-01', 'account' => 'staff@example.org'];
        $role = match ($occasion) {
            'contact-confirmation', 'contact-reply' => 'visitor',
            'contact-operator'                      => 'operator',
            'password-reset-requests'               => 'system',
            default                                 => 'staff',
        };
        $request = new NotificationRequest($occasion, 'footer-test', $role, 'recipient@example.org', $locale, $branding, $requestFields ?? $fields, MailFooterExample::INTERNAL[5]);
        $data = $request->toArray();

        if (!$footer instanceof OperatorFooterSnapshot) {
            unset($data['branding']['operatorFooter']);
        } elseif ($legacyFooter) {
            $data['branding']['operatorFooter']['version'] = 1;
            unset($data['branding']['operatorFooter']['details'], $data['branding']['operatorFooter']['links']);
        }
        $intent = MailIntent::queue($occasion, 'footer-test', $role, $request->address, [
            'request' => $data,
            'sender'  => ['from' => MailFooterExample::INTERNAL[3], 'bounce' => MailFooterExample::INTERNAL[4], 'publicReply' => MailFooterExample::INTERNAL[5]],
        ], new \DateTimeImmutable());
        $loader = new ChainLoader([new ArrayLoader($overrides), new FilesystemLoader(\dirname(__DIR__, 3) . '/templates/core')]);
        $sealer = self::createStub(FieldSealer::class);
        $sealer->method('open')->willReturn('https://example.org/token');
        $builder = new MailMessageBuilder(new Environment($loader, ['autoescape' => 'name', 'strict_variables' => true]), $sealer, 'https://example.com', $tokensFile);

        return $builder->build($intent)->email;
    }
}
