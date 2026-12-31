<?php

declare(strict_types=1);

namespace App\Tests\Unit\Mail;

use App\Core\Mail\Infrastructure\Mime\MailMessageBuilder;
use App\Core\Shared\Application\BrandingSnapshot;
use App\Core\Shared\Application\FieldSealer;
use App\Core\Shared\Application\NotificationRequest;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Twig\Environment;
use Twig\Loader\FilesystemLoader;

/** The call to action of a mail is an https link or a link of the site's own configured origin, which a development stack serves on http. */
#[Group('critical')]
final class MailLinkOriginTest extends TestCase
{
    public function testAnHttpBaseUrlRendersTheButtonAndTheFallbackAndBothPartsCarryTheSameLink(): void
    {
        $link = 'http://localhost:10252/admin/reset-password?token=abc_DEF-123';
        $mail = $this->render('http://localhost:10252', $link);

        self::assertSame(2, substr_count($mail['html'], 'href="' . $link . '"'), 'the button and the address fallback');
        self::assertStringContainsString($link, $mail['text']);
        $urls = static function (string $body): array {
            preg_match_all('~https?://[^\s"\'<>]+~', str_replace('&amp;', '&', $body), $matches);

            return array_values(array_unique(array_filter($matches[0], static fn (string $url): bool => str_contains($url, '/reset-password?'))));
        };
        self::assertSame($urls($mail['text']), $urls($mail['html']));
    }

    public function testAForeignOriginRendersNoButtonAndNoFallback(): void
    {
        foreach (['http://evil.invalid/admin/reset-password?token=x', 'http://localhost:10253/admin/reset-password?token=x', 'http://localhost:10252.evil.invalid/x', 'javascript:alert(1)'] as $link) {
            $mail = $this->render('http://localhost:10252', $link);

            self::assertStringNotContainsString('<a href="' . $link, $mail['html'], $link);
            self::assertStringNotContainsString('<td class="mail-button"', $mail['html'], $link);
        }
    }

    public function testHttpsLinksKeepWorking(): void
    {
        $link = 'https://example.org/admin/reset-password?token=x';

        self::assertStringContainsString('href="' . $link . '"', $this->render('https://example.org', $link)['html']);
        self::assertStringContainsString('href="' . $link . '"', $this->render('', $link)['html']);
    }

    public function testTextPartStartsWithTheHeadingNotTheSiteName(): void
    {
        $text = $this->render('https://example.org', 'https://example.org/admin/reset-password?token=x')['text'];

        self::assertStringStartsNotWith('Example Site', $text);
        self::assertMatchesRegularExpression('/\A\S[^\n]*\n\n/', $text);
    }

    /** @return array{subject: string, html: string, text: string} */
    private function render(string $base, string $link): array
    {
        $backend = \dirname(__DIR__, 3);
        $branding = new BrandingSnapshot('Example Site', 'en', ['en']);
        $request = new NotificationRequest('password-reset', 'link-origin-test', 'staff', 'staff@example.org', 'en', $branding, ['link' => FieldSealer::PREFIX . $link]);
        $twig = new Environment(new FilesystemLoader($backend . '/templates/core'), ['autoescape' => 'name', 'strict_variables' => true]);

        $sealer = self::createStub(FieldSealer::class);
        $sealer->method('open')->willReturnCallback(static fn (string $value): string => substr($value, \strlen(FieldSealer::PREFIX)));

        return new MailMessageBuilder($twig, $sealer, $base)->render($request);
    }
}
