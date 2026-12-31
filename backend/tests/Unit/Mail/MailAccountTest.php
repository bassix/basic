<?php

declare(strict_types=1);

namespace App\Tests\Unit\Mail;

use App\Core\Mail\Domain\MailAccount;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class MailAccountTest extends TestCase
{
    private const array SMTP = ['host' => 'smtp.example.test', 'port' => 587, 'encryption' => 'starttls', 'username' => 'smtp-user', 'password' => 'cipher-smtp'];
    private const array IMAP = ['host' => '', 'port' => 993, 'encryption' => 'tls', 'username' => '', 'password' => null];

    public function testTransportChangesInvalidateOnlyTheirVerificationAndDisplayChangesDoNot(): void
    {
        $account = MailAccount::create('Mailbox', 'Sender', self::SMTP, self::IMAP, new \DateTimeImmutable('2026-11-09T10:00:00Z'), 'admin-1');
        $account->markVerified('smtp');
        $account->markVerified('imap');
        $account->update(1, 'Mailbox 2', 'New sender', self::SMTP, self::IMAP, new \DateTimeImmutable('2026-11-09T10:01:00Z'), 'admin-1');
        self::assertTrue($account->view()['smtp']['verified']);
        self::assertTrue($account->view()['imap']['verified']);
        $smtp = self::SMTP;
        $smtp['host'] = 'smtp2.example.test';
        $account->update(1, 'Mailbox 2', 'New sender', $smtp, self::IMAP, new \DateTimeImmutable('2026-11-09T10:02:00Z'), 'admin-1');
        self::assertFalse($account->view()['smtp']['verified']);
        self::assertTrue($account->view()['imap']['verified']);
    }

    public function testExplicitEmptyPasswordClearsWhileNullPreserves(): void
    {
        $account = MailAccount::create('Mailbox', 'Sender', self::SMTP, self::IMAP, new \DateTimeImmutable(), 'admin');
        $account->update(1, 'Mailbox', 'Sender', self::SMTP, self::IMAP, new \DateTimeImmutable(), 'admin');
        self::assertSame('cipher-smtp', $account->ciphertexts()['smtp']);
        $smtp = self::SMTP;
        $smtp['password'] = '';
        $account->update(1, 'Mailbox', 'Sender', $smtp, self::IMAP, new \DateTimeImmutable(), 'admin');
        self::assertNull($account->ciphertexts()['smtp']);
    }

    public function testSuccessfulSmtpVerificationActivatesAndLaterConnectionEditKeepsSelectionButInvalidatesReadiness(): void
    {
        $account = MailAccount::create('Mailbox', 'Sender', self::SMTP, self::IMAP, new \DateTimeImmutable(), 'admin');
        $account->verifySmtpAtVersion(1, $account->smtpFingerprint());
        self::assertTrue($account->smtpReady());
        self::assertTrue($account->smtpActivated());

        $smtp = self::SMTP;
        $smtp['host'] = 'smtp2.example.test';
        $account->update(1, 'Mailbox', 'Sender', $smtp, self::IMAP, new \DateTimeImmutable(), 'admin');
        self::assertTrue($account->smtpActivated());
        self::assertFalse($account->smtpReady());
        self::assertFalse($account->view()['smtp']['verified']);
    }

    public function testImapStarttlsNeverCountsAsVerified(): void
    {
        $tls = MailAccount::create('Mailbox', 'Sender', self::SMTP, self::IMAP, new \DateTimeImmutable(), 'admin');
        $tls->markVerified('imap');
        self::assertTrue($tls->imapVerified());
        self::assertTrue($tls->view()['imap']['verified']);

        $imap = self::IMAP;
        $imap['encryption'] = 'starttls';
        $starttls = MailAccount::create('Mailbox', 'Sender', self::SMTP, $imap, new \DateTimeImmutable(), 'admin');
        $starttls->markVerified('imap');
        self::assertFalse($starttls->imapVerified());
        self::assertFalse($starttls->view()['imap']['verified']);
    }
}
