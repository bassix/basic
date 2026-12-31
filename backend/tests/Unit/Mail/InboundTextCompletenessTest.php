<?php

declare(strict_types=1);

namespace App\Tests\Unit\Mail;

use App\Core\Mail\Application\InboundMessage;
use App\Core\Mail\Infrastructure\Imap\DdeboerIncomingMailbox;
use App\Core\Mail\Infrastructure\Imap\ImapListing;
use App\Core\Mail\Infrastructure\Imap\InboundParts;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Symfony\Component\Cache\Adapter\ArrayAdapter;
use Symfony\Component\Process\Process;

/** The actual pure decoder must either return the entire supported text or explicitly reject it. */
#[Group('critical')]
final class InboundTextCompletenessTest extends TestCase
{
    public function testOnlyTextIsFetchedEvenWithALargePhotoAndAnAttachedMessage(): void
    {
        $part = (object) ['type' => 0, 'subtype' => 'PLAIN', 'bytes' => 6];
        $name = (object) ['attribute' => 'filename', 'value' => 'photo.jpg'];
        $photo = (object) ['type' => 5, 'disposition' => 'attachment', 'dparameters' => [$name], 'bytes' => 3145728];
        $tree = (object) ['parts' => [$photo, (object) ['type' => 2, 'parts' => [$part]], $part]];
        $fetched = [];
        $fetch = static function (string $number) use (&$fetched): string {
            $fetched[] = $number;

            return 'Answer';
        };
        [$text, $files, $total] = new InboundParts(3200000, $fetch)->read($tree);
        self::assertSame(['Answer', 2, ['3']], [$text, $total, $fetched]);
        self::assertSame(['name' => 'photo.jpg', 'bytes' => 3145728, 'part' => '1', 'type' => 'image/octet-stream', 'encoding' => 0], $files[0]);

        [$empty, , $photos, $state] = new InboundParts(3200000, $fetch)->read($photo);
        self::assertSame(['', 1, 'complete'], [$empty, $photos, $state]);

        $part->bytes = 262145;
        $name->value = "bad\r\nBcc: <img>\x00\u{202e}" . str_repeat('ä', 2048);
        [$text, $files, , $state] = new InboundParts(3200000, $fetch)->read($tree);
        $summary = $files[0]['name'];
        self::assertSame(['', 'unreadable'], [$text, $state]);
        self::assertSame(['3'], $fetched);
        self::assertStringNotContainsString('Bcc:', $summary);
        self::assertDoesNotMatchRegularExpression('/[<>\r\x00\x{202e}]/u', $summary);
        self::assertLessThan(160, mb_strlen($summary));
    }

    #[DataProvider('bodies')]
    public function testCompleteOrUnavailable(string $raw, int $encoding, ?string $charset, bool $html, ?string $expected): void
    {
        $part = (object) ['type' => 0, 'subtype' => $html ? 'html' : 'plain', 'encoding' => $encoding, 'parameters' => [(object) ['attribute' => 'charset', 'value' => $charset]]];
        [$actual, , , $state] = new InboundParts(\strlen($raw), static fn (): string => $raw)->read($part);

        if (null === $expected) {
            self::assertSame('%%invalid' === $raw ? 'unreadable' : 'shortened', $state);
            self::assertLessThanOrEqual(65535, \strlen($actual));
            self::assertTrue(mb_check_encoding($actual, 'UTF-8'));
            self::assertSame('%%invalid' === $raw ? 0 : 65535, \strlen($actual));
        } else {
            self::assertSame('complete', $state);
            self::assertSame($expected, $actual);
        }
    }

    public function testFooterAndSplitLatinName(): void
    {
        $photo = (object) ['type' => 5, 'dparameters' => [(object) ['attribute' => 'filename*1*', 'value' => 'ln.pdf'], (object) ['attribute' => 'filename*0*', 'value' => "ISO-8859-1''K%F6"]]];
        $part = (object) ['type' => 0, 'subtype' => 'plain', 'encoding' => 3];
        $tree = (object) ['parts' => [$photo, $part]];
        [$text, $files, , $state] = new InboundParts(90, static fn (): string => base64_encode('Answer!') . "\r\n-- List footer")->read($tree);
        self::assertSame(['Answer!', 'Köln.pdf', 'shortened'], [$text, $files[0]['name'], $state]);
    }

    public function testNestedAlternativeDoesNotFetchHtmlUnlessRequested(): void
    {
        $plain = (object) ['type' => 0, 'subtype' => 'plain', 'bytes' => 10];
        $html = (object) ['type' => 0, 'subtype' => 'html', 'bytes' => 300000];
        $logo = (object) ['type' => 5, 'subtype' => 'JPEG', 'encoding' => 3, 'bytes' => 4304684];
        $tree = (object) ['subtype' => 'alternative', 'parts' => [$plain, (object) ['subtype' => 'related', 'parts' => [$html, $logo]]]];
        $calls = [];
        $fetch = static function (string $number) use (&$calls): string {
            $calls[] = $number;

            return '1' === $number ? 'Yes' : '<p>Yes</p>';
        };
        [$text, $files, $count, $state, $body] = new InboundParts(5000000, $fetch)->read($tree);
        self::assertSame(['Yes', 1, 'complete', '', ['1']], [$text, $count, $state, $body, $calls]);
        self::assertSame(['image/jpeg', 3, '2.2'], [$files[0]['type'], $files[0]['encoding'], $files[0]['part']]);
        self::assertSame(3145731, $files[0]['bytes']);
        $html->bytes = 10;
        [$text, , , , $body] = new InboundParts(5000000, $fetch, true)->read($tree);
        self::assertSame(['Yes', '<p>Yes</p>', ['1', '1', '2.1']], [$text, $body, $calls]);
    }

    public function testUnclosedHeadsHaveLinearCost(): void
    {
        $raw = str_pad('', 262144, '<head>');
        $start = hrtime(true);
        [$text] = new InboundParts(\strlen($raw), static fn (): string => $raw)->read((object) ['type' => 0, 'subtype' => 'html']);
        self::assertLessThan(1_000_000_000, hrtime(true) - $start);
        self::assertSame('', $text);
    }

    public function testMalformedAddressesCannotBlockEitherReaderOrRecovery(): void
    {
        if ($this->runMailboxInChild(__FUNCTION__)) {
            return;
        }

        [$file, $name] = $this->localMailbox();

        try {
            // Without a stored UIDVALIDITY, c-client can generate a different one when a reopen crosses a second.
            foreach (['From: a b c <x@@y', "From: a@example.org\nTo: a <x@@y", 'From: a@example.org, b@example.org', 'From: visitor@example.org'] as $index => $header) {
                $base = 0 === $index ? "X-IMAPbase: 1234567890 4\n" : '';
                file_put_contents($file, "From visitor@example.org Mon Dec  1 10:00:00 2025\n{$base}X-UID: " . ($index + 1) . "\n$header\nIn-Reply-To: <thread@example.org>\n\nAnswer $index\n\n", FILE_APPEND);
            }
            $stream = imap_open($name, '', '', OP_READONLY);
            self::assertInstanceOf(\IMAP\Connection::class, $stream);

            try {
                $folder = self::createStub(\Ddeboer\Imap\MailboxInterface::class);
                $folder->method('getFullEncodedName')->willReturn($name);
                $connection = self::createStub(\Ddeboer\Imap\ConnectionInterface::class);
                $connection->method('getMailbox')->willReturn($folder);
                $connection->method('getResource')->willReturn(new \Ddeboer\Imap\ImapResource($stream));
                $imap = new \App\Core\Mail\Infrastructure\Imap\ImapConnection(self::createStub(\App\Core\Mail\Application\MailCredentialVault::class), \App\Core\Mail\Application\MailRoutePolicy::fromEnvironment(['DOCKER_MODE' => 'dev']), 'mailer', '1143', 'none', 'test-user', connector: static fn (): \PHPUnit\Framework\MockObject\Stub => $connection);
                $account = \App\Core\Mail\Domain\MailAccount::create('Mailbox', 'Sender', ['host' => '', 'port' => 587, 'encryption' => 'starttls', 'username' => '', 'password' => null], ['host' => 'mailer', 'port' => 1143, 'encryption' => 'none', 'username' => 'test-user', 'password' => null], new \DateTimeImmutable(), 'admin');
                $logger = $this->createMock(\Psr\Log\LoggerInterface::class);
                $logger->expects(self::once())->method('warning')->with('Unreadable incoming mail header.', ['uid' => 99999, 'validity' => 9]);
                $listing = new ImapListing(new ArrayAdapter(), $logger);
                $reader = new DdeboerIncomingMailbox($imap, $listing, $logger);
                $method = new \ReflectionMethod($reader, 'message');
                $missing = $method->invoke($reader, $stream, 99999, 1, 123, null, PHP_INT_MAX, 9);
                self::assertTrue($missing->fault);
                $select = new \ReflectionMethod($reader, 'selectedHeaders');
                $raw = "From: first@example.org\nFrom: second@example.org\nReferences: <old>\n " . str_repeat('x', 33000) . "\nIn-Reply-To: <id@example.org>\n";
                self::assertSame("In-Reply-To: <id@example.org>\r\n", $select->invoke($reader, $raw));
                $scan = new \App\Core\Shared\Application\InboundScan('key', static fn (InboundMessage $header): bool => true, static function (): void {}, null);
                $initial = $reader->read($account, 'INBOX', null, 0, 50, $scan);
                self::assertTrue($initial->cursorReset);
                self::assertSame(1234567890, $initial->uidValidity);
                self::assertSame([], $initial->messages);
                $end = $initial->highestScannedUid;
                self::assertGreaterThanOrEqual(4, $end);
                $changed = $reader->read($account, 'INBOX', $initial->uidValidity + 1, 100, 50, $scan);
                self::assertSame([true, $end, []], [$changed->cursorReset, $changed->highestScannedUid, $changed->messages]);
                $history = new \App\Core\Shared\Application\InboundScan('key', $scan->matches, $scan->checkpoint, null, $end);

                foreach ([$scan, $history] as $pass) {
                    $batch = $reader->read($account, 'INBOX', $initial->uidValidity, 0, 50, $pass);
                    self::assertSame('Answer 3', $batch->messages[3]->text);
                    self::assertNull($batch->messages[2]->reportedFrom);
                    self::assertSame('<thread@example.org>', $batch->messages[2]->inReplyTo);
                }
                $bounces = new \App\Core\Mail\Infrastructure\Imap\DdeboerBounceMailbox($imap, $listing)->read($account, null, 0, 50);
                self::assertStringContainsString('Answer 3', implode('', $bounces->messages));

                foreach ([1, 2] as $lost) {
                    $probe = imap_open($name, '', '', OP_READONLY);
                    self::assertInstanceOf(\IMAP\Connection::class, $probe);
                    $rows = array_map(static fn (int $n): object => (object) ['uid' => imap_uid($probe, $n)], [1, 2, 3]);
                    $cut = new DdeboerIncomingMailbox($imap, $listing, $logger, static function (\IMAP\Connection $socket, int $uid) use ($rows, $lost): string|false {
                        if ($uid === $rows[$lost - 1]->uid) {
                            imap_close($socket);

                            return '';
                        }

                        return imap_fetchheader($socket, $uid, FT_UID);
                    });
                    $window = new \ReflectionMethod($cut, 'window');

                    try {
                        [$prefix, $cursor] = $window->invoke($cut, $probe, $rows, 9, 1, $rows[2]->uid, 3, PHP_INT_MAX, null);
                        self::assertSame(2, $lost);
                        self::assertSame([$rows[0]->uid], array_column($prefix, 'uid'));
                        self::assertIsInt($rows[1]->uid);
                        self::assertSame($rows[1]->uid - 1, $cursor);
                    } catch (\RuntimeException $error) {
                        self::assertSame(1, $lost);
                        self::assertSame('Lost mailbox connection.', $error->getMessage());
                    }
                }
            } finally {
                imap_close($stream);
                imap_errors();
            }
        } finally {
            $this->removeMailbox($file);
        }
    }

    public function testRealMailboxSections(): void
    {
        if ($this->runMailboxInChild(__FUNCTION__)) {
            return;
        }

        $plain = "Content-Type: text/plain\n\n";
        $photo = "Content-Type: image/jpeg\nContent-Disposition: attachment;\n filename*0*=UTF-8''Grundriss%20;\n filename*1*=Erdgeschoss%20K%C3%B6ln.pdf\n\nphoto";
        $bodies = [
            [$plain, $photo, $plain . 'Hier das Foto vom Schaden, bitte zurueckrufen.'],
            [$plain . 'Erster Absatz.', $photo, $plain . 'Zweiter Absatz: bitte Termin am Montag.'],
            [$plain, "Content-Type: text/html\n\n<head>bad</head><style>css</style><script>x</script><p>Hallo<br>Montag</p>"],
            [...array_fill(0, 22, $photo), $plain . 'Last'],
            [$plain . 'Ignored'],
            [$plain . 'After'],
            [$plain . 'Robot'],
            [$plain . 'Report'],
            [$plain . 'Bounce'],
        ];
        [$file, $name] = $this->localMailbox();

        try {
            foreach ($bodies as $i => $parts) {
                $kind = 2 === $i ? 'alternative' : 'mixed';
                $extra = match ($i) {
                    4       => 'X-Test: ' . str_repeat('a', 33000) . "\n",
                    5       => "Auto-Submitted: no\n",
                    6       => "Auto-Submitted: auto-replied\n",
                    7       => "Content-Type: multipart/report\n",
                    8       => "Return-Path: <>\n",
                    default => '',
                };
                $transit = 0 === $i ? str_repeat("Received: from relay.example.org by mx.example.org\nARC-Seal: i=1; a=rsa-sha256; d=example.org; b=abcdef\n", 1100) : '';
                file_put_contents($file, "From visitor@example.org Mon Dec  1 10:00:00 2025\n{$transit}From: visitor@example.org\nTo: team@example.org\nIn-Reply-To: <id@example.org>\nReferences: " . implode(' ', array_map(static fn (int $n): string => "<$n@example.org>", range(1, 25))) . "\n" . $extra . "MIME-Version: 1.0\nContent-Type: multipart/$kind; boundary=\"part\"\n\n--part\n" . implode("\n--part\n", $parts) . "\n--part--\n\n", FILE_APPEND);
            }
            $stream = imap_open($name, '', '', OP_READONLY);
            self::assertInstanceOf(\IMAP\Connection::class, $stream);

            try {
                $reader = new \ReflectionClass(DdeboerIncomingMailbox::class)->newInstanceWithoutConstructor();
                new \ReflectionProperty($reader, 'fetchHeader')->setValue($reader, null);
                $method = new \ReflectionMethod($reader, 'message');
                $messages = [];

                foreach (range(1, 9) as $index) {
                    $message = $method->invoke($reader, $stream, imap_uid($stream, $index), 50000, 123);
                    self::assertInstanceOf(InboundMessage::class, $message);
                    $messages[] = $message;
                }
                self::assertSame(['Hier das Foto vom Schaden, bitte zurueckrufen.', "Erster Absatz.\nZweiter Absatz: bitte Termin am Montag.", "Hallo\nMontag", 'Last', 'Ignored', 'After', 'Robot', '', 'Bounce'], array_column($messages, 'text'));
                self::assertSame(['visitor@example.org', ['team@example.org'], '<id@example.org>'], [$messages[0]->reportedFrom, $messages[0]->reportedTo, $messages[0]->inReplyTo]);
                self::assertFalse($messages[4]->fault);
                self::assertSame([false, true, false, true], array_column(\array_slice($messages, 5), 'automatic'));
                self::assertSame(22, $messages[3]->attachmentCount);
                self::assertCount(20, $messages[3]->attachments);
                self::assertSame('Grundriss Erdgeschoss Köln.pdf', $messages[0]->attachments[0]['name']);
                self::assertSame('<25@example.org>', $messages[0]->references[0]);
                self::assertCount(19, $messages[0]->references);

                $rows = [];

                foreach (range(1, 6) as $index) {
                    $uid = imap_uid($stream, $index);
                    self::assertIsInt($uid);
                    $rows[] = (object) ['uid' => $uid, 'size' => 1 === $index ? 262144 : 262145, 'udate' => 2 === $index ? 99 : 100];
                }
                $markers = [];
                $scan = new \App\Core\Shared\Application\InboundScan(str_repeat('b', 64), static fn (InboundMessage $header): bool => true, static function (?string $value) use (&$markers): void {
                    $markers[] = $value;
                }, '9:' . $rows[2]->uid, $rows[5]->uid, 100);
                $window = new \ReflectionMethod($reader, 'window');
                [$batch, $highest] = $window->invoke($reader, $stream, $rows, 9, $rows[0]->uid, $rows[5]->uid, 5, PHP_INT_MAX, $scan);
                self::assertSame([$messages[0]->text], array_column($batch, 'text'));
                self::assertSame($rows[2]->uid - 1, $highest);
                [$retried, $highest] = $window->invoke($reader, $stream, $rows, 9, $highest + 1, $rows[5]->uid, 5, PHP_INT_MAX, $scan);
                self::assertSame(["Hallo\nMontag"], array_column($retried, 'text'));
                self::assertSame($rows[2]->uid, $highest);
                self::assertSame('9:' . $rows[0]->uid . ':1', $markers[0]);
                self::assertContains('9:' . $rows[2]->uid . ':2', $markers);
                $fresh = new \App\Core\Shared\Application\InboundScan($scan->sourceKey, $scan->matches, $scan->checkpoint, null);
                [$rest, $highest] = $window->invoke($reader, $stream, $rows, 9, $highest + 1, $rows[5]->uid, 5, PHP_INT_MAX, $fresh);
                self::assertSame(['Last', 'Ignored', 'After'], array_column($rest, 'text'));
                self::assertSame([false, false, false, false, false], array_column([...$batch, ...$retried, ...$rest], 'fault'));
                self::assertSame($rows[5]->uid, $highest);
                $logger = $this->createMock(\Psr\Log\LoggerInterface::class);
                $logger->expects(self::once())->method('warning')->with('Unreadable mailbox entry.', ['uid' => $rows[1]->uid, 'validity' => 9]);
                $listing = new ImapListing(new ArrayAdapter(), $logger);
                $checked = new \ReflectionMethod($listing, 'checked');
                $check = static fn (array $entries, int $validity): mixed => $checked->invoke($listing, $stream, $entries, $rows[0]->uid, $rows[5]->uid, 'incoming', $validity, true);
                self::assertSame($rows, $check($rows, 9));

                // A refused listing with exactly one mail waiting never counts as an omission, however often it happens.
                foreach (range(1, 4) as $refusal) {
                    try {
                        $checked->invoke($listing, $stream, [], $rows[0]->uid, $rows[0]->uid, 'incoming', 9, true);
                        self::fail('Refused listing ' . $refusal . ' passed the waiting mail.');
                    } catch (\RuntimeException $error) {
                        self::assertSame('Mailbox listing failed.', $error->getMessage());
                    }
                }
                $partial = $rows;
                unset($partial[1]);

                foreach ([9, 10, 9] as $validity) {
                    try {
                        $check($partial, $validity);
                        self::fail('An unconfirmed omission must stop the scan.');
                    } catch (\RuntimeException $error) {
                        self::assertSame('Missing mailbox entry.', $error->getMessage());
                    }
                }
                [$continued, $position] = $window->invoke($reader, $stream, $check($partial, 9), 9, $rows[0]->uid, $rows[5]->uid, 6, PHP_INT_MAX, $fresh);
                self::assertSame([false, true, false, false, false, false], array_column($continued, 'fault'));
                self::assertSame($rows[5]->uid, $position);
                $marker = '9:' . $rows[0]->uid;

                foreach ([1, 2] as $attempt) {
                    self::assertNull($method->invoke($reader, $stream, $rows[0]->uid, 10, 123, $fresh, 0, 9));
                    self::assertSame($marker . ':' . $attempt, end($markers));
                    $fresh = new \App\Core\Shared\Application\InboundScan($scan->sourceKey, $scan->matches, $scan->checkpoint, end($markers));
                }
                [$fallback, $position] = $window->invoke($reader, $stream, $rows, 9, $rows[0]->uid, $rows[5]->uid, 5, PHP_INT_MAX, $fresh);
                self::assertSame(['unreadable'], array_column($fallback, 'textState'));
                self::assertSame($rows[0]->uid, $position);
                $retry = new \App\Core\Shared\Application\InboundScan($scan->sourceKey, $scan->matches, $scan->checkpoint, '9:' . $rows[0]->uid . ':2');
                $header = $method->invoke($reader, $stream, $rows[0]->uid, 10, 123, $retry, PHP_INT_MAX, 9);
                self::assertSame(['unreadable', '<id@example.org>', 'visitor@example.org', false], [$header->textState, $header->inReplyTo, $header->reportedFrom, $header->fault]);
                self::assertNull($method->invoke($reader, $stream, $rows[0]->uid, 10, 123, $scan, 0, 9));
                [$deferred, $position] = $window->invoke($reader, $stream, $rows, 9, $rows[0]->uid, $rows[5]->uid, 5, 0, $scan);
                self::assertSame([[], $rows[0]->uid - 1], [$deferred, $position]);
                $live = new \App\Core\Shared\Application\InboundScan($scan->sourceKey, $scan->matches, $scan->checkpoint, null);
                [$one, $position] = $window->invoke($reader, $stream, $rows, 9, $rows[0]->uid, $rows[5]->uid, 5, 0, $live);
                self::assertSame([$batch[0]->text], array_column($one, 'text'));
                self::assertSame($rows[1]->uid - 1, $position);

                $disconnect = new \App\Core\Shared\Application\InboundScan($scan->sourceKey, $scan->matches, static function (?string $value) use ($stream, $rows, &$markers): void {
                    $markers[] = $value;

                    if ('9:' . $rows[1]->uid . ':1' === $value) {
                        imap_close($stream);
                    }
                }, null);
                [$prefix, $position] = $window->invoke($reader, $stream, $rows, 9, $rows[0]->uid, $rows[5]->uid, 5, PHP_INT_MAX, $disconnect);
                self::assertSame([$messages[0]->text], array_column($prefix, 'text'));
                self::assertSame($rows[1]->uid - 1, $position);
                self::assertSame('9:' . $rows[1]->uid . ':1', end($markers));
            } finally {
                try {
                    imap_close($stream);
                } catch (\Error) {
                    // The disconnect probe already closed this stream.
                }
                imap_errors();
            }
        } finally {
            $this->removeMailbox($file);
        }
    }

    /** @return iterable<string, array{string,int,?string,bool,?string}> */
    public static function bodies(): iterable
    {
        yield 'implicit end of head' => ['<head><title>Hidden</title><script>"<body>secret"</script><body>Visible</body>', 0, 'UTF-8', true, 'Visible'];

        yield 'normal UTF-8' => ['Hello €', 0, 'UTF-8', false, 'Hello €'];

        yield 'exact supported byte boundary' => [str_repeat('a', 65532) . '€', 0, 'UTF-8', false, str_repeat('a', 65532) . '€'];

        yield 'ASCII overflow' => [str_repeat('a', 65536), 0, 'UTF-8', false, null];

        yield 'two-byte boundary overflow' => [str_repeat('a', 65535) . 'é tail', 0, 'UTF-8', false, null];

        yield 'three-byte boundary overflow' => [str_repeat('a', 65535) . '€ tail', 0, 'UTF-8', false, null];

        yield 'four-byte boundary overflow' => [str_repeat('a', 65535) . '😀 tail', 0, 'UTF-8', false, null];

        yield 'HTML entity overflow' => [str_repeat('a', 65535) . '&euro; tail', 0, 'UTF-8', true, null];

        yield 'normal HTML' => ['<p>One &amp; two</p>', 0, 'UTF-8', true, 'One & two'];

        yield 'charset expansion overflow' => [str_repeat("\x80", 21846), 0, 'Windows-1252', false, null];

        yield 'normal charset conversion' => ["Price \x80", 0, 'Windows-1252', false, 'Price €'];

        yield 'base64 supported' => [base64_encode('Hello €'), 3, 'UTF-8', false, 'Hello €'];

        yield 'quoted printable supported' => ['Hello =E2=82=AC', 4, 'UTF-8', false, 'Hello €'];

        yield 'unsupported charset' => ['Hello', 0, 'unsupported-charset', false, 'Hello'];

        yield 'invalid base64' => ['%%invalid', 3, 'UTF-8', false, null];

        yield 'incomplete UTF-8' => ["Hello \xc3", 0, null, false, 'Hello Ã'];

        yield 'Polish' => ["\xA3\xF3d\x9F", 0, 'Windows-1250', false, 'Łódź'];

        yield 'Latin' => ["K\xF6ln", 0, null, false, 'Köln'];

        yield 'broken' => ["K\xF6ln", 0, 'UTF-8', false, 'Köln'];

        yield 'ASCII label' => ['👨‍👩‍👧', 0, 'us-ascii', false, '👨‍👩‍👧'];

        yield 'mixed' => ["Grüße \xff Köln", 0, 'UTF-8', false, 'Grüße ÿ Köln'];

        yield 'cells' => ['<table><tr><th>Preis</th><td>50</td></tr></table>', 0, 'UTF-8', true, 'Preis 50'];

        yield 'Word' => ["\x93\x80\x94", 0, 'ISO-8859-1', false, '“€”'];
    }

    // c-client caches HOME. Run one method per fresh CLI with the normal PHPUnit rules, but only
    // Composer as bootstrap. A file entry point avoids PHPUnit's stdin and temporary result file.
    private function runMailboxInChild(string $method): bool
    {
        if ($method === getenv('TEST_LOCAL_MAILBOX')) {
            return false;
        }

        $process = new Process([
            \PHP_BINARY, 'vendor/bin/phpunit', '--bootstrap', 'vendor/autoload.php',
            '--order-by=default', '--do-not-record-test-run-history', '--colors=never',
            '--filter', '/::' . $method . '$/', __FILE__,
        ], \dirname(__DIR__, 3), ['TEST_LOCAL_MAILBOX' => $method]);
        $process->run();
        $output = $process->getOutput();
        self::assertSame(0, $process->getExitCode(), $output . $process->getErrorOutput());
        self::assertSame('', $process->getErrorOutput());
        preg_match('/^OK \(1 test, (\d+) assertions\)$/m', $output, $matches);
        $count = (int) ($matches[1] ?? 0);

        if ($count < 1) {
            self::fail('Expected one completed mailbox test with assertions. ' . $output);
        }

        $this->addToAssertionCount($count);

        return true;
    }

    /**
     * A file the mail library opens as a mailbox, and the name it takes. Debian's c-client refuses absolute names, and as
     * root (the pipeline) every local file: there the process reads it as www-data by its name below HOME. The library
     * keeps user and home of its first call, therefore each of these tests runs in a process of its own.
     *
     * @return array{string,string}
     */
    private function localMailbox(): array
    {
        self::assertFalse(class_exists(\App\Kernel::class, false), 'The isolated mailbox reader must not boot the database kernel.');
        $home = sys_get_temp_dir() . '/mailbox-' . bin2hex(random_bytes(6));
        self::assertTrue(mkdir($home));
        $file = $home . '/box';
        self::assertSame(0, file_put_contents($file, ''));

        if ('Linux' !== \PHP_OS_FAMILY) {
            return [$file, $file];
        }
        putenv('HOME=' . $home);

        if (0 === posix_geteuid()) {
            self::assertTrue(chown($home, 33) && chown($file, 33) && posix_seteuid(33));
        }

        return [$file, 'box'];
    }

    private function removeMailbox(string $file): void
    {
        if (0 === posix_getuid()) {
            posix_seteuid(0);
        }
        unlink($file);
        rmdir(\dirname($file));
    }
}
