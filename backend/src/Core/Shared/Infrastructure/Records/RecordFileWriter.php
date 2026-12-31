<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure\Records;

use App\Core\Shared\Application\FieldSealer;
use App\Core\Shared\Application\Records\RecordsRefused;

/**
 * The encrypted record file: one readable JSON line (format, version, release, time and the file key, sealed with SECRETS_KEY),
 * then XChaCha20-Poly1305 messages with their length in front. The readable line is authenticated with every message, and the
 * last message carries the closing mark, so a changed, reordered or shortened file never opens.
 */
final class RecordFileWriter
{
    public const string FORMAT = 'basic-records';
    public const int VERSION = 1;
    public const int CHUNK = 524288;

    /** Larger than any row: a legal text has at most 256 KiB, a file chunk 512 KiB. */
    public const int MAX_MESSAGE = 33554432;

    /** @param resource $stream */
    private function __construct(private $stream, private readonly string $path, private string $state, private readonly string $head)
    {
    }

    /** @param array<string, string> $about */
    public static function create(string $path, FieldSealer $sealer, array $about): self
    {
        $stream = PrivateFiles::create($path);

        if (false === $stream) {
            throw new RecordsRefused('The record file cannot be created: ' . $path);
        }
        $key = sodium_crypto_secretstream_xchacha20poly1305_keygen();
        $head = json_encode(['format' => self::FORMAT, 'version' => self::VERSION, ...$about, 'key' => $sealer->seal(base64_encode($key))], \JSON_THROW_ON_ERROR|\JSON_UNESCAPED_SLASHES) . "\n";
        [$state, $start] = sodium_crypto_secretstream_xchacha20poly1305_init_push($key);
        sodium_memzero($key);
        $writer = new self($stream, $path, $state, $head);
        $writer->put($head . $start);

        return $writer;
    }

    /**
     * The text of a row or a mark. A dry run asks for it too, so that it stops where the export would stop.
     *
     * @param array<string, mixed> $value
     *
     * @throws RecordsRefused
     */
    public static function encode(array $value): string
    {
        $text = json_encode($value, \JSON_THROW_ON_ERROR|\JSON_UNESCAPED_SLASHES|\JSON_UNESCAPED_UNICODE);

        return \strlen($text) < self::MAX_MESSAGE - SODIUM_CRYPTO_SECRETSTREAM_XCHACHA20POLY1305_ABYTES ? $text : throw new RecordsRefused(\sprintf('A row is larger than the record file can hold (%d MiB).', self::MAX_MESSAGE >> 20));
    }

    /** @param array<string, mixed> $value */
    public function json(array $value): void
    {
        $this->push(self::encode($value), SODIUM_CRYPTO_SECRETSTREAM_XCHACHA20POLY1305_TAG_MESSAGE);
    }

    public function bytes(string $chunk): void
    {
        $this->push($chunk, SODIUM_CRYPTO_SECRETSTREAM_XCHACHA20POLY1305_TAG_MESSAGE);
    }

    /** @param array<string, mixed> $end */
    public function finish(array $end): void
    {
        $this->push(json_encode($end, \JSON_THROW_ON_ERROR), SODIUM_CRYPTO_SECRETSTREAM_XCHACHA20POLY1305_TAG_FINAL);

        if (!fflush($this->stream) || !fsync($this->stream)) {
            throw $this->full();
        }
        fclose($this->stream);
    }

    private function full(): RecordsRefused
    {
        return new RecordsRefused('There is no room for the record file, or its folder cannot be written: ' . \dirname($this->path) . '. Make room and export again.');
    }

    private function push(string $message, int $tag): void
    {
        // The function moves the state on; written back so that it is seen as a change.
        $state = $this->state;
        $sealed = sodium_crypto_secretstream_xchacha20poly1305_push($state, $message, $this->head, $tag);
        $this->state = $state;
        $this->put(pack('N', \strlen($sealed)) . $sealed);
    }

    private function put(string $bytes): void
    {
        if (\strlen($bytes) !== @fwrite($this->stream, $bytes)) {
            throw $this->full();
        }
    }
}
