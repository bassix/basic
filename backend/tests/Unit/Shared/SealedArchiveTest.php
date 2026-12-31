<?php

declare(strict_types=1);

namespace App\Tests\Unit\Shared;

use App\Core\Shared\Infrastructure\Backup\SealedArchive;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

/** A sealed backup opens with its private key only, and any change of it is refused (#2626). */
#[Group('critical')]
final class SealedArchiveTest extends TestCase
{
    private const string NAME = 'acme-prod-backup-20270115T031500Z-mariadb.tar.gz';
    private const int RECORD = 1024 * 1024;

    /** First line, sealed key, header of the stream, record with the name. */
    private const int BEGINNING = 22 + 80 + 24 + 256 + 17;

    /** @return iterable<string, array{int}> */
    public static function sizes(): iterable
    {
        yield 'empty' => [0];

        yield 'one byte' => [1];

        yield 'one byte less than a record' => [self::RECORD - 1];

        yield 'exactly one record' => [self::RECORD];

        yield 'two records and a rest' => [2 * self::RECORD + 5];
    }

    #[DataProvider('sizes')]
    public function testAnArchiveComesBackUnchangedWithItsName(int $size): void
    {
        $private = SealedArchive::createPrivateKey();
        $archive = $size > 0 ? random_bytes($size) : '';
        [$sealed, $checksum] = $this->seal($archive, SealedArchive::publicKeyOf($private));

        self::assertSame(hash('sha256', $sealed), $checksum);
        self::assertSame([$archive, self::NAME, $checksum], $this->open($sealed, $private));
    }

    public function testNothingOfTheArchiveIsReadableAndEveryCopyIsDifferent(): void
    {
        $public = SealedArchive::publicKeyOf(SealedArchive::createPrivateKey());
        [$first] = $this->seal(str_repeat('canary-of-the-database ', 1000), $public);
        [$second] = $this->seal(str_repeat('canary-of-the-database ', 1000), $public);

        self::assertStringNotContainsString('canary', $first);
        self::assertStringNotContainsString('acme-prod', $first);
        self::assertNotSame($first, $second);
    }

    public function testAnotherPrivateKeyDoesNotOpenIt(): void
    {
        [$sealed] = $this->seal('content', SealedArchive::publicKeyOf(SealedArchive::createPrivateKey()));
        $this->assertRefused('the private key does not belong to this copy, or its beginning is damaged', $sealed, SealedArchive::createPrivateKey());
    }

    public function testEveryChangeIsRefused(): void
    {
        $private = SealedArchive::createPrivateKey();
        [$sealed] = $this->seal(random_bytes(2 * self::RECORD + 5), SealedArchive::publicKeyOf($private));
        $record = self::RECORD + 17;
        $damaged = 'the copy is damaged or incomplete';

        foreach ([30 => 'the private key does not belong to this copy, or its beginning is damaged', 110 => $damaged, 200 => $damaged, self::BEGINNING + 7 => $damaged, \strlen($sealed) - 1 => $damaged] as $position => $message) {
            $changed = $sealed;
            $changed[$position] = \chr(\ord($changed[$position]) ^ 1);
            $this->assertRefused($message, $changed, $private);
        }
        $this->assertRefused($damaged, substr($sealed, 0, -1), $private);
        $this->assertRefused($damaged, substr($sealed, 0, self::BEGINNING + 2 * $record), $private);
        $this->assertRefused($damaged, substr($sealed, 0, self::BEGINNING), $private);
        $this->assertRefused($damaged, $sealed . 'x', $private);
        $this->assertRefused($damaged, substr($sealed, 0, self::BEGINNING) . substr($sealed, self::BEGINNING + $record, $record) . substr($sealed, self::BEGINNING, $record) . substr($sealed, self::BEGINNING + 2 * $record), $private);
        $this->assertRefused('this is no sealed backup', "\x1f\x8b" . $sealed, $private);
        $this->assertRefused('this is no sealed backup', '', $private);
    }

    /** Everybody who has the public key can make a copy that opens. Its name must not lead out of a folder or add a line to the output. */
    public function testANameThatIsNoPlainNameIsRefusedOnBothSides(): void
    {
        $private = SealedArchive::createPrivateKey();
        $public = SealedArchive::publicKeyOf($private);
        self::assertSame('forged', $this->forged(self::NAME, $private)[0], 'Control: a copy that is made by hand opens.');

        foreach (['.', '..', '', '../' . self::NAME, '/etc/' . self::NAME, self::NAME . "\nbackup-seal: sha256=" . str_repeat('0', 64), self::NAME . "\n", self::NAME . "\t", self::NAME . "\0", str_repeat('n', 201)] as $name) {
            $this->assertFails('the name of the archive is not usable', fn (): array => SealedArchive::seal($this->stream('content'), $this->stream(''), $public, $name, hash('sha256', 'content')));
            $this->assertFails('the name of the archive is not usable', fn (): array => $this->forged($name, $private));
        }
    }

    public function testTheTwoKeysCannotTakeEachOthersPlaceAndNoMessageShowsOne(): void
    {
        $private = SealedArchive::createPrivateKey();
        $public = SealedArchive::publicKeyOf($private);

        $this->assertFails('a key that begins with backup-public: is needed here', fn (): array => $this->seal('content', $private));
        $this->assertFails('a key that begins with backup-private: is needed here', static fn (): string => SealedArchive::publicKeyOf($public));
        $this->assertFails('a key that begins with backup-private: is needed here', static fn (): string => SealedArchive::publicKeyOf('backup-private:' . base64_encode('too short')));
    }

    public function testATargetThatTakesNoBytesIsReported(): void
    {
        $readOnly = fopen('php://memory', 'r');
        self::assertIsResource($readOnly);
        $public = SealedArchive::publicKeyOf(SealedArchive::createPrivateKey());
        $this->assertFails('writing failed (is the target full?)', fn (): array => SealedArchive::seal($this->stream('content'), $readOnly, $public, self::NAME, hash('sha256', 'content')));
    }

    public function testAnArchiveThatIsNotTheCheckedOneNeverBecomesACopyThatOpens(): void
    {
        $private = SealedArchive::createPrivateKey();

        foreach (['', 'conten', 'Content', str_repeat('x', 2 * self::RECORD)] as $read) {
            $sealed = $this->stream('');
            $this->assertFails('the archive changed while it was read, or was not read in full', fn (): array => SealedArchive::seal($this->stream($read), $sealed, SealedArchive::publicKeyOf($private), self::NAME, hash('sha256', 'content')));
            $this->assertRefused('the copy is damaged or incomplete', (string) stream_get_contents($sealed, null, 0), $private);
        }
    }

    /** @return array{string, string} the content and the name of a copy that somebody made without the class, with nothing but the public key */
    private function forged(string $name, string $private): array
    {
        $key = sodium_crypto_secretstream_xchacha20poly1305_keygen();
        [$state, $header] = sodium_crypto_secretstream_xchacha20poly1305_init_push($key);
        $line = "sealed-backup 1\n";
        $box = sodium_crypto_box_seal($key, (string) base64_decode(substr(SealedArchive::publicKeyOf($private), \strlen(SealedArchive::PUBLIC_PREFIX)), true));
        $copy = $line . $box . $header . sodium_crypto_secretstream_xchacha20poly1305_push($state, str_pad($name, 256), $line)
            . sodium_crypto_secretstream_xchacha20poly1305_push($state, 'forged', '', \SODIUM_CRYPTO_SECRETSTREAM_XCHACHA20POLY1305_TAG_FINAL);
        $archive = $this->stream('');
        [$found] = SealedArchive::open($this->stream($copy), $archive, $private);

        return [(string) stream_get_contents($archive, null, 0), $found];
    }

    /** @return array{string, string} the copy and the checksum that is printed for it */
    private function seal(string $archive, string $publicKey): array
    {
        $sealed = $this->stream('');
        [$bytes, $checksum, $end] = SealedArchive::seal($this->stream($archive), $sealed, $publicKey, self::NAME, hash('sha256', $archive));
        $copy = (string) stream_get_contents($sealed, null, 0);
        self::assertSame(\strlen($copy), $bytes, 'the host never reads more than this from the other machine');
        self::assertSame(hash('sha256', substr($copy, -1048576)), $end, 'and compares its last MiB with this');

        return [$copy, $checksum];
    }

    /** @return array{string, string, string} the archive, its name and the checksum of the copy that was opened */
    private function open(string $sealed, string $privateKey): array
    {
        $archive = $this->stream('');
        [$name, $checksum] = SealedArchive::open($this->stream($sealed), $archive, $privateKey);

        return [(string) stream_get_contents($archive, null, 0), $name, $checksum];
    }

    private function assertRefused(string $message, string $sealed, string $privateKey): void
    {
        $this->assertFails($message, fn (): array => $this->open($sealed, $privateKey));
    }

    /** @param callable(): mixed $call */
    private function assertFails(string $message, callable $call): void
    {
        try {
            $call();
        } catch (\RuntimeException $error) {
            self::assertSame($message, $error->getMessage());

            return;
        }
        self::fail('Expected: ' . $message);
    }

    /** @return resource */
    private function stream(string $content)
    {
        $stream = fopen('php://memory', 'w+');
        self::assertIsResource($stream);
        fwrite($stream, $content);
        rewind($stream);

        return $stream;
    }
}
