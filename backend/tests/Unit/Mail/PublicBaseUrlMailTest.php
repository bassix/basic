<?php

declare(strict_types=1);

namespace App\Tests\Unit\Mail;

use App\Core\Mail\Infrastructure\Mime\MailMessageBuilder;
use App\Core\Shared\Application\BrandingSnapshot;
use App\Core\Shared\Application\FieldSealer;
use App\Core\Shared\Application\NotificationRequest;
use App\Core\Site\Application\GetOperatorMailFooter;
use App\Core\Site\Application\GetPublicOperator;
use App\Core\Site\Application\OperatorRules;
use App\Core\Site\Application\PublicContacts;
use App\Core\Site\Application\ReleasedConditionalFields;
use App\Core\Site\Application\SiteRepository;
use App\Core\Site\Infrastructure\Persistence\FilesystemLegalContent;
use App\Tests\Support\MailFooterExample;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Twig\Environment;
use Twig\Loader\FilesystemLoader;

#[Group('critical')]
final class PublicBaseUrlMailTest extends TestCase
{
    /** @return iterable<string, array{string, bool}> */
    public static function bases(): iterable
    {
        yield 'localhost' => ['https://localhost:10210', true];

        yield 'documentation IPv4 stage' => ['https://192.0.2.30:20210', true];

        yield 'IPv6 with base path' => ['https://[::1]:10210/site/', true];

        yield 'DNS with base path' => ['https://example.org/site/', true];

        yield 'empty' => ['', false];

        yield 'http' => ['http://localhost:10210', false];

        yield 'userinfo' => ['https://user:secret@localhost:10210', false];

        yield 'query' => ['https://localhost:10210?redirect=evil', false];

        yield 'fragment' => ['https://192.0.2.30:20210#fragment', false];

        yield 'traversal' => ['https://localhost:10210/site/../', false];
    }

    #[DataProvider('bases')]
    public function testConfiguredBaseControlsRenderedFooterLinksAndLogo(string $base, bool $valid): void
    {
        $mail = $this->render($base);

        if (!$valid) {
            self::assertStringNotContainsString('<img', $mail['html']);
            self::assertStringNotContainsString('href="https://', $mail['html']);
            self::assertStringNotContainsString('https://', $mail['text']);

            return;
        }
        $base = rtrim($base, '/');
        self::assertStringContainsString('src="' . $base . '/assets/brand/mail/logo.png?v=1"', $mail['html']);
        $document = \Dom\HTMLDocument::createFromString($mail['html']);
        self::assertCount(1, $document->querySelectorAll('img'));
        self::assertSame('mail-logo', $document->querySelector('img')?->getAttribute('class'));

        foreach (['legal-notice', 'privacy', 'contact'] as $slug) {
            $url = $base . '/en/' . $slug;
            self::assertStringContainsString('href="' . $url . '"', $mail['html']);
            self::assertStringContainsString($url, $mail['text']);
        }
    }

    public function testOperatorSuppliedLogoKeepsTheStrictHttpsRule(): void
    {
        foreach (['https://localhost:10210/logo.png', 'https://192.0.2.30:20210/logo.png', 'http://example.org/logo.png'] as $logo) {
            self::assertStringContainsString('src="https://localhost:10210/assets/brand/mail/logo.png?v=1"', $this->render('https://localhost:10210', $logo)['html']);
        }
        $logo = 'https://example.org/logo.png';
        self::assertStringContainsString('src="' . $logo . '"', $this->render('', $logo)['html']);
    }

    public function testLogoVersionIsConfigurationAndFieldCanariesNeverReachImageAttributes(): void
    {
        $mail = $this->render('https://example.org', "https://example.org/logo.png\r\n\" onerror=\"canary-logo", 7);
        $document = \Dom\HTMLDocument::createFromString($mail['html']);
        self::assertCount(1, $document->querySelectorAll('img'));
        $image = $document->querySelector('.mail-logo');
        self::assertSame('https://example.org/assets/brand/mail/logo.png?v=7', $image?->getAttribute('src'));
        self::assertSame('Example Site', $image->getAttribute('alt'));
        self::assertCount(0, $document->querySelectorAll('img[onerror]'));
        self::assertStringNotContainsString('canary-logo', $mail['html']);
    }

    public function testOutlookWidthComesFromTheTokenSetAndIsOmittedWithoutOne(): void
    {
        $tokens = json_decode((string) file_get_contents(\dirname(__DIR__, 4) . '/design/tokens.email.json'), true, flags: \JSON_THROW_ON_ERROR);
        $logo = fn (array $set): ?\Dom\Element => \Dom\HTMLDocument::createFromString($this->render('https://localhost:10210', null, 1, $this->tokensFile($set))['html'])->querySelector('.mail-logo');
        self::assertSame((string) $tokens['logoWidth'], $logo($tokens)?->getAttribute('width'), 'The width of the effective mail logo: 161 for the starter file, the generated one for a build-out with an SVG logo.');
        self::assertSame('240', $logo([...$tokens, 'logoWidth' => 240])?->getAttribute('width'));
        unset($tokens['logoWidth']);
        self::assertFalse($logo($tokens)?->hasAttribute('width'));
    }

    /** @param array<string, mixed> $set */
    private function tokensFile(array $set): string
    {
        $file = tempnam(sys_get_temp_dir(), 'tokens-email');
        self::assertIsString($file);
        file_put_contents($file, json_encode($set, \JSON_THROW_ON_ERROR));
        register_shutdown_function(static fn (): bool => @unlink($file));

        return $file;
    }

    /** @return array{subject: string, html: string, text: string} */
    private function render(string $base, ?string $logo = null, int $logoVersion = 1, string $tokensFile = ''): array
    {
        $backend = \dirname(__DIR__, 3);
        $site = self::createStub(SiteRepository::class);
        $site->method('operator')->willReturn(MailFooterExample::operator(true));
        $rules = OperatorRules::fromFile($backend . '/config/operator-rules.yaml');
        $footer = new GetOperatorMailFooter(
            new GetPublicOperator(
                $site,
                new ReleasedConditionalFields($rules)
            ),
            new PublicContacts($site),
            new FilesystemLegalContent($backend . '/../content'),
            MailFooterExample::modules(),
            $base
        );
        $branding = new BrandingSnapshot('Example Site', 'en', ['en'], logoUrl: $logo, operatorFooter: $footer(['en']));
        $request = new NotificationRequest('contact-operator', 'base-url-test', 'operator', 'recipient@example.org', 'en', $branding, ['name' => 'Ada', 'email' => 'visitor@example.org', 'subject' => 'Hello', 'message' => 'A message.']);
        $twig = new Environment(new FilesystemLoader($backend . '/templates/core'), ['autoescape' => 'name', 'strict_variables' => true]);

        return new MailMessageBuilder($twig, self::createStub(FieldSealer::class), $base, $tokensFile, logoVersion: $logoVersion)->render($request);
    }
}
