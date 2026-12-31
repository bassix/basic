<?php

declare(strict_types=1);

namespace App\Tests\Unit\Mail;

use App\Core\Mail\Application\BusinessMailKinds;
use App\Core\Mail\Domain\MailAccount;
use App\Core\Mail\Domain\MailArchive;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Mail\Infrastructure\Persistence\FilesystemMailSnapshotStore;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class MailSnapshotAndArchiveTest extends TestCase
{
    private const string ID = '019a0000-0000-7000-8000-000000000021';

    public function testSnapshotKeepsExactBytesAndDetectsCorruption(): void
    {
        $root = realpath(sys_get_temp_dir()) . '/basic-mail-unit-' . bin2hex(random_bytes(6));
        $store = new FilesystemMailSnapshotStore($root);
        $intent = $this->intent('contact-reply');
        self::assertTrue($intent->claim('worker', new \DateTimeImmutable('2026-11-10T00:00:00+00:00'), 60));
        $bytes = 'Message-ID: <' . self::ID . "@basic.invalid>\r\nX-Basic-Intent: " . self::ID . "\r\n\r\nOriginal";
        $first = $store->stage($intent, $bytes, ['subject' => 'Subject', 'html' => '<p>Original</p>', 'text' => 'Original']);
        $intent->prepare($first['path'], hash('sha256', $first['bytes']), $first['sidecarSha256'], \strlen($first['bytes']), self::ID . '@basic.invalid', 'Subject');
        self::assertSame($bytes, $store->read($intent));
        self::assertSame('<p>Original</p>', $store->preview($intent)['html']);
        self::assertSame($bytes, $store->stage($intent, 'Changed', ['subject' => 'Changed', 'html' => '', 'text' => ''])['bytes']);
        file_put_contents($root . '/' . $first['path'], 'tampered');
        $this->expectException(\RuntimeException::class);
        $store->read($intent);
    }

    public function testOnlyExplicitBusinessKindsRetainBodies(): void
    {
        self::assertTrue(BusinessMailKinds::retainsContent('contact-reply'));
        self::assertTrue(BusinessMailKinds::retainsContent('mail-account-test'));
        self::assertFalse(BusinessMailKinds::retainsContent('invitation'));
        self::assertFalse(BusinessMailKinds::retainsContent('password-reset'));
        self::assertFalse(BusinessMailKinds::retainsContent('new-occasion'));
    }

    public function testErasureRemovesStagedOrphanAndSidecarCorruptionBlocksPreview(): void
    {
        $root = realpath(sys_get_temp_dir()) . '/basic-mail-unit-' . bin2hex(random_bytes(6));
        $store = new FilesystemMailSnapshotStore($root);
        $intent = $this->intent('contact-reply');
        $intent->claim('worker', new \DateTimeImmutable('2026-11-10T00:00:00+00:00'), 60);
        $bytes = 'Message-ID: <' . self::ID . "@basic.invalid>\r\nX-Basic-Intent: " . self::ID . "\r\n\r\nOriginal";
        $staged = $store->stage($intent, $bytes, ['subject' => 'Subject', 'html' => '<p>Original</p>', 'text' => 'Original']);
        $path = $root . '/' . $staged['path'];
        self::assertFileExists($path);
        self::assertFileExists($path . '.json');
        $store->delete($intent);
        self::assertFileDoesNotExist($path);
        self::assertFileDoesNotExist($path . '.json');

        $staged = $store->stage($intent, $bytes, ['subject' => 'Subject', 'html' => '<p>Original</p>', 'text' => 'Original']);
        $intent->prepare($staged['path'], hash('sha256', $staged['bytes']), $staged['sidecarSha256'], \strlen($staged['bytes']), self::ID . '@basic.invalid', 'Subject');
        file_put_contents($path . '.json', '{"tampered":true}');
        self::assertSame($bytes, $store->read($intent));
        $this->expectException(\RuntimeException::class);
        $store->preview($intent);
    }

    public function testErasureRemovesOnlyItsInterruptedTaggedTemporaryFiles(): void
    {
        $root = realpath(sys_get_temp_dir()) . '/basic-mail-unit-' . bin2hex(random_bytes(6));
        $store = new FilesystemMailSnapshotStore($root);
        $intent = $this->intent('contact-reply');
        $path = $root . '/2026/11/' . self::ID . '.eml';
        self::assertTrue(mkdir(\dirname($path), 0700, true));
        $ownMimeTemp = \dirname($path) . '/.mail-' . self::ID . '-mime';
        $ownSidecarTemp = \dirname($path) . '/.mail-' . self::ID . '-sidecar';
        $otherTemp = \dirname($path) . '/.mail-019a0000-0000-7000-8000-000000000099-other';
        file_put_contents($path, 'Private MIME');
        file_put_contents($path . '.json', 'Private preview');
        file_put_contents($ownMimeTemp, 'Interrupted MIME');
        file_put_contents($ownSidecarTemp, 'Interrupted preview');
        file_put_contents($otherTemp, 'Another intent');

        try {
            $store->delete($intent);
            self::assertFileDoesNotExist($path);
            self::assertFileDoesNotExist($path . '.json');
            self::assertFileDoesNotExist($ownMimeTemp);
            self::assertFileDoesNotExist($ownSidecarTemp);
            self::assertFileExists($otherTemp);
            $store->delete($intent);
            self::assertFileExists($otherTemp);
        } finally {
            @unlink($otherTemp);
            @rmdir(\dirname($path));
            @rmdir(\dirname($path, 2));
            @rmdir($root);
        }
    }

    public function testErasureCannotTreatAnOccupiedUntraversableDirectoryAsMissing(): void
    {
        $root = realpath(sys_get_temp_dir()) . '/basic-mail-unit-' . bin2hex(random_bytes(6));
        $store = new FilesystemMailSnapshotStore($root);
        self::assertTrue(mkdir($root . '/2026', 0700, true));
        file_put_contents($root . '/2026/11', 'Occupied directory path');

        try {
            $this->expectException(\RuntimeException::class);
            $store->deletePath('2026/11/' . self::ID . '.eml');
        } finally {
            self::assertFileExists($root . '/2026/11');
            @unlink($root . '/2026/11');
            @rmdir($root . '/2026');
            @rmdir($root);
        }
    }

    public function testArchiveHasIndependentBoundedAppendAndUidEvidence(): void
    {
        $intent = $this->intent('contact-reply');
        $now = new \DateTimeImmutable('2026-11-10T00:00:00+00:00');
        $intent->claim('smtp-worker', $now, 60);
        $intent->prepare('2026/11/' . self::ID . '.eml', str_repeat('a', 64), str_repeat('b', 64), 10, self::ID . '@basic.invalid', 'Subject');
        $account = MailAccount::create('Primary', 'Sender', ['host' => 'smtp.example.test', 'port' => 587, 'encryption' => 'starttls', 'username' => 'user', 'password' => null], ['host' => 'imap.example.test', 'port' => 993, 'encryption' => 'tls', 'username' => 'user', 'password' => null], $now, 'admin');
        $account->updatePolicy(1, 'allowed', 'imap', 'Sent', false, [], $now, 'admin');
        $account->markVerified('imap');
        $archive = MailArchive::forAccepted($intent, $now);
        self::assertSame('pending', $archive->status());
        self::assertSame($account->imapFingerprint(), $archive->imapFingerprint);
        self::assertTrue($archive->claim('imap-worker', $now, 60));
        self::assertTrue($archive->appending());
        $archive->retryableFailure('imap_down');
        self::assertSame('pending', $archive->status());
        self::assertTrue($archive->claim('imap-worker', $now->modify('+60 seconds'), 60));
        self::assertTrue($archive->appending());
        self::assertFalse($archive->appending());
        $archive->stored(5678, 42, $now->modify('+61 seconds'));
        self::assertSame('stored', $archive->status());
        self::assertSame(5678, $archive->uidValidity());
        self::assertSame(42, $archive->uid());
    }

    public function testVerifiedExplicitImapCopyIsPendingWhenSmtpRouteIsSink(): void
    {
        $intent = $this->intent('contact-reply', 'sink');
        $now = new \DateTimeImmutable('2026-11-10T00:00:00+00:00');
        $intent->claim('smtp-worker', $now, 60);
        $intent->prepare('2026/11/' . self::ID . '.eml', str_repeat('a', 64), str_repeat('b', 64), 10, self::ID . '@basic.invalid', 'Subject');
        $archive = MailArchive::forAccepted($intent, $now);
        self::assertSame('pending', $archive->status());
        self::assertSame('active', $archive->accountId);
        self::assertSame(1, $archive->accountVersion);
        self::assertNull($intent->transportAccountId);
    }

    public function testImapFingerprintIgnoresSignatureButChangesWithFolder(): void
    {
        $now = new \DateTimeImmutable('2026-11-10T00:00:00+00:00');
        $account = MailAccount::create('Primary', 'Sender', ['host' => 'smtp.example.test', 'port' => 587, 'encryption' => 'starttls', 'username' => 'user', 'password' => null], ['host' => 'imap.example.test', 'port' => 993, 'encryption' => 'tls', 'username' => 'user', 'password' => null], $now, 'admin');
        $account->updatePolicy(1, 'allowed', 'imap', 'Sent', false, [], $now, 'admin');
        $fingerprint = $account->imapFingerprint();
        $account->updatePolicy(1, 'allowed', 'imap', 'Sent', false, ['en' => 'Thank you'], $now, 'admin');
        self::assertSame($fingerprint, $account->imapFingerprint());
        $account->updatePolicy(1, 'allowed', 'imap', 'Sent Items', false, ['en' => 'Thank you'], $now, 'admin');
        self::assertNotSame($fingerprint, $account->imapFingerprint());
    }

    private function intent(string $occasion, string $route = 'account'): MailIntent
    {
        return MailIntent::queueWithId(self::ID, $occasion, '019a0000-0000-7000-8000-000000000022', 'visitor', 'visitor@example.test', ['sender' => ['copyMode' => 'imap', 'imapVerified' => true, 'sentFolder' => 'Sent', 'imapAccountId' => 'active', 'imapAccountVersion' => 1, 'imapFingerprint' => hash('sha256', json_encode(['imap.example.test', 993, 'tls', 'user', 'Sent'], JSON_THROW_ON_ERROR))]], new \DateTimeImmutable('2026-11-10T00:00:00+00:00'), 'sink' === $route ? null : 'active', 'sink' === $route ? null : 1, transportRoute: $route);
    }
}
