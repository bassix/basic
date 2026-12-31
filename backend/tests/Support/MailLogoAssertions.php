<?php

declare(strict_types=1);

namespace App\Tests\Support;

use PHPUnit\Framework\Attributes\After;
use PHPUnit\Framework\Attributes\Before;

trait MailLogoAssertions
{
    /** @var array{?string, ?string} */
    private array $originalMailBase = [null, null];

    #[Before(10)]
    protected function configureMailLogoBase(): void
    {
        $this->originalMailBase = [$_SERVER['APP_PUBLIC_BASE_URL'] ?? null, $_ENV['APP_PUBLIC_BASE_URL'] ?? null];
        $_SERVER['APP_PUBLIC_BASE_URL'] = $_ENV['APP_PUBLIC_BASE_URL'] = 'https://mail.example.org';
    }

    #[After]
    protected function restoreMailLogoBase(): void
    {
        [$_SERVER['APP_PUBLIC_BASE_URL'], $_ENV['APP_PUBLIC_BASE_URL']] = $this->originalMailBase;

        if (null === $_SERVER['APP_PUBLIC_BASE_URL']) {
            unset($_SERVER['APP_PUBLIC_BASE_URL']);
        }

        if (null === $_ENV['APP_PUBLIC_BASE_URL']) {
            unset($_ENV['APP_PUBLIC_BASE_URL']);
        }
    }

    private static function assertMailLogo(string $html, ?string $url = null, int $bodyImages = 0): void
    {
        $document = \Dom\HTMLDocument::createFromString($html);
        self::assertCount(1 + $bodyImages, $document->querySelectorAll('img'), 'Only the brand logo and declared campaign images may load.');
        self::assertCount(1, $document->querySelectorAll('.mail-header img.mail-logo'));
        self::assertCount(0, $document->querySelectorAll('.mail-header a, .mail-header [href]'));
        $image = $document->querySelector('.mail-logo');
        $url ??= 'https://mail.example.org/assets/brand/mail/logo.png?v=' . self::getContainer()->getParameter('app.mail_logo_version');
        self::assertSame($url, $image?->getAttribute('src'));
        self::assertSame('48', $image->getAttribute('height'));
    }

    private static function assertNoLayoutHeading(string $html): void
    {
        self::assertCount(0, \Dom\HTMLDocument::createFromString($html)->querySelectorAll('h1.mail-heading'), 'contact-reply and newsletter carry no layout heading.');
    }
}
