<?php

declare(strict_types=1);

namespace App\Tests\Integration\Mail;

use App\Core\Mail\Infrastructure\Mime\MailMessageBuilder;
use App\Tests\Support\MailWorker;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;

/** AK-30-03 (R-30-03, RFC 2369 and 8058): the composer adds both unsubscribe headers for the kind `newsletter` and for no other kind. */
final class UnsubscribeHeadersTest extends KernelTestCase
{
    private const string LINK = 'https://example.com/unsubscribe/4f9c1d2e8a7b6c5d3e2f1a0b9c8d7e6f';
    private int $built = 0;

    public function testANewsletterCarriesBothHeadersAndOtherKindsCarryNone(): void
    {
        $newsletter = $this->build('newsletter', ['subject' => 'News', 'markdown' => 'Hello', 'unsubscribeUrl' => self::LINK]);
        self::assertSame('<' . self::LINK . '>', $newsletter->getHeaders()->getHeaderBody('List-Unsubscribe'));
        self::assertSame('List-Unsubscribe=One-Click', $newsletter->getHeaders()->getHeaderBody('List-Unsubscribe-Post'));

        $other = $this->build('probe-notice', ['name' => 'Ada', 'subject' => 'Hi', 'message' => 'Hello', 'unsubscribeUrl' => self::LINK]);
        self::assertFalse($other->getHeaders()->has('List-Unsubscribe'));
        self::assertFalse($other->getHeaders()->has('List-Unsubscribe-Post'));
    }

    public function testANewsletterWithoutAnHttpsLinkIsRefusedNotSentWithoutTheHeaders(): void
    {
        foreach ([[], ['unsubscribeUrl' => 'http://example.com/u/abc'], ['unsubscribeUrl' => 'https://example.com/u/a>b']] as $extra) {
            try {
                $this->build('newsletter', ['subject' => 'News', 'markdown' => 'Hello'] + $extra);
                self::fail('The newsletter must not be built.');
            } catch (\InvalidArgumentException $exception) {
                self::assertStringContainsString('unsubscribe', $exception->getMessage());
            }
        }
    }

    /** R-30-31, R-95-50: a CR or LF in the subject can neither add a header nor survive in the Subject, and raw HTML or a script in the body is gone from both parts. */
    public function testHeaderAndHtmlCanariesOfACampaignAreNeutralised(): void
    {
        $mail = $this->build('newsletter', ['subject' => "Hello\r\nBcc: evil@example.org\r\nX-Canary: 1", 'markdown' => "<script>alert(1)</script>\n\n[x](javascript:alert(2))\n\n<b onmouseover=alert(3)>bold</b>", 'preheader' => "Line\r\nBcc: evil2@example.org", 'unsubscribeUrl' => self::LINK]);
        $headers = $mail->getHeaders();

        self::assertFalse($headers->has('Bcc'));
        self::assertFalse($headers->has('X-Canary'));
        self::assertStringNotContainsString("\n", (string) $mail->getSubject());
        self::assertStringNotContainsString("\r", (string) $mail->getSubject());
        self::assertSame(['reader' . $this->built . '@example.org'], array_map(static fn (\Symfony\Component\Mime\Address $address): string => $address->getAddress(), $mail->getTo()), 'Only the recipient is addressed.');

        foreach ([(string) $mail->getHtmlBody(), (string) $mail->getTextBody()] as $body) {
            self::assertStringNotContainsString('<script', $body);
            self::assertStringNotContainsString('javascript:', $body);
            self::assertStringNotContainsString('onmouseover', $body);
        }
    }

    /** @param array<string,string> $fields */
    private function build(string $occasion, array $fields): \Symfony\Component\Mime\Email
    {
        $container = self::getContainer();
        $message = MailWorker::queue($container, 'reader' . ++$this->built . '@example.org', 'visitor', $fields, null, 'en', $occasion);
        $builder = $container->get(MailMessageBuilder::class);
        self::assertInstanceOf(MailMessageBuilder::class, $builder);

        return $builder->build(MailWorker::intent($container, $message))->email;
    }
}
