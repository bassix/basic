<?php

declare(strict_types=1);

namespace App\Tests\Unit\Shared;

use App\Core\Shared\Application\Records\RecordsRefused;
use App\Core\Shared\Infrastructure\Crypto\SodiumFieldSealer;
use App\Core\Shared\Infrastructure\Records\RecordFileReader;
use App\Core\Shared\Infrastructure\Records\RecordFileWriter;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

/** The encrypted record file (#2600): private, unreadable without the host key, and never accepted when a byte is missing or changed. */
#[Group('critical')]
final class RecordFileTest extends TestCase
{
    private const string SECRET = 'canary-visitor@example.org';

    private string $path;

    protected function setUp(): void
    {
        // On some systems the folder for temporary files lies behind a link itself.
        $this->path = realpath(sys_get_temp_dir()) . '/record-file-' . bin2hex(random_bytes(6));
        $file = RecordFileWriter::create($this->path, $this->sealer('a'), ['release' => '3.9.0']);
        $file->json(['table' => 'contact_request', 'row' => ['email' => self::SECRET]]);
        $file->bytes("\0binary");
        $file->finish(['end' => ['contact_request' => 1]]);
    }

    protected function tearDown(): void
    {
        @unlink($this->path);
    }

    public function testItIsPrivateEncryptedAndReadsBackInOrder(): void
    {
        self::assertSame(0600, fileperms($this->path) & 0777);
        $bytes = (string) file_get_contents($this->path);
        self::assertStringNotContainsString(self::SECRET, $bytes);
        self::assertStringContainsString('"version":1', explode("\n", $bytes, 2)[0]);

        $file = RecordFileReader::open($this->path, $this->sealer('a'));
        self::assertSame(['table' => 'contact_request', 'row' => ['email' => self::SECRET]], $file->next());
        self::assertSame("\0binary", $file->bytes());
        self::assertFalse($file->closed());
        self::assertSame(['end' => ['contact_request' => 1]], $file->next());
        self::assertTrue($file->closed());
        self::assertNull($file->next());
    }

    /** @return iterable<string, array{\Closure(string): string, string}> */
    public static function damages(): iterable
    {
        yield 'a changed byte in a record' => [static fn (string $bytes): string => substr_replace($bytes, 'x' === $bytes[-40] ? 'y' : 'x', -40, 1), 'damaged'];

        yield 'the last record is missing' => [static fn (string $bytes): string => substr($bytes, 0, -60), 'damaged'];

        yield 'something was appended' => [static fn (string $bytes): string => $bytes . 'x', 'damaged'];

        yield 'the readable line was changed' => [static fn (string $bytes): string => str_replace('3.9.0', '3.9.1', $bytes), 'damaged'];

        yield 'another version' => [static fn (string $bytes): string => str_replace('"version":1', '"version":2', $bytes), 'format version 2'];

        yield 'another kind of file' => [static fn (string $bytes): string => "{}\n" . $bytes, 'not a record file'];

        yield 'an empty file' => [static fn (string $bytes): string => '', 'not a record file'];
    }

    /** @param \Closure(string): string $damage */
    #[DataProvider('damages')]
    public function testADamagedFileIsRefused(\Closure $damage, string $message): void
    {
        file_put_contents($this->path, $damage((string) file_get_contents($this->path)));
        $this->expectException(RecordsRefused::class);
        $this->expectExceptionMessageIsOrContains($message);
        $file = RecordFileReader::open($this->path, $this->sealer('a'));
        $file->next();
        $file->bytes();
        $file->next();
    }

    public function testAnotherHostKeyDoesNotOpenIt(): void
    {
        $this->expectException(RecordsRefused::class);
        $this->expectExceptionMessageIsOrContains('another SECRETS_KEY');
        RecordFileReader::open($this->path, $this->sealer('b'));
    }

    public function testAnExistingFileIsNeverOverwritten(): void
    {
        $this->expectException(RecordsRefused::class);
        RecordFileWriter::create($this->path, $this->sealer('a'), []);
    }

    private function sealer(string $key): SodiumFieldSealer
    {
        return new SodiumFieldSealer(base64_encode(str_repeat($key, SODIUM_CRYPTO_SECRETBOX_KEYBYTES)), null, 'prod');
    }
}
