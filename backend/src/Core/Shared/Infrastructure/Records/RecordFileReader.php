<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure\Records;

use App\Core\Shared\Application\FieldSealer;
use App\Core\Shared\Application\Records\RecordsRefused;

/** Reads what RecordFileWriter wrote. Every message is authenticated before it is handed on; next() returns null only after the closing mark. */
final class RecordFileReader
{
    private const int MAX_HEAD = 4096;

    private const string DAMAGED = 'The record file is damaged or incomplete.';

    private bool $closed = false;

    /**
     * @param resource                                  $stream
     * @param array{release: string, createdAt: string} $origin
     */
    private function __construct(private $stream, private readonly string $path, private string $state, private readonly string $head, private readonly array $origin)
    {
    }

    public static function open(string $path, FieldSealer $sealer): self
    {
        try {
            $stream = PrivateFiles::open($path);
        } catch (RecordsRefused) {
            throw new RecordsRefused('The record file cannot be read: ' . $path);
        }
        $head = (string) fgets($stream, self::MAX_HEAD);
        $about = json_decode($head, true, 4);

        if (!\is_array($about) || RecordFileWriter::FORMAT !== ($about['format'] ?? null) || !\is_string($about['key'] ?? null)) {
            throw new RecordsRefused('This is not a record file of app:records:export.');
        }

        if (RecordFileWriter::VERSION !== ($about['version'] ?? null)) {
            throw new RecordsRefused(\sprintf('The record file has format version %s, this release reads version %d.', json_encode($about['version'] ?? null), RecordFileWriter::VERSION));
        }

        try {
            $key = (string) base64_decode($sealer->open($about['key']), true);
        } catch (\InvalidArgumentException) {
            throw new RecordsRefused('The record file was written with another SECRETS_KEY. Take the key over from the old installation.');
        }
        $start = (string) fread($stream, SODIUM_CRYPTO_SECRETSTREAM_XCHACHA20POLY1305_HEADERBYTES);

        if (SODIUM_CRYPTO_SECRETSTREAM_XCHACHA20POLY1305_KEYBYTES !== \strlen($key) || SODIUM_CRYPTO_SECRETSTREAM_XCHACHA20POLY1305_HEADERBYTES !== \strlen($start)) {
            throw new RecordsRefused(self::DAMAGED);
        }

        $origin = ['release' => self::text($about['release'] ?? null), 'createdAt' => self::text($about['createdAt'] ?? null)];

        return new self($stream, $path, sodium_crypto_secretstream_xchacha20poly1305_init_pull($start, $key), $head, $origin);
    }

    /**
     * Release and time of the export. Genuine as soon as one message was read, because every message authenticates the first line.
     *
     * @return array{release: string, createdAt: string}
     */
    public function origin(): array
    {
        return $this->origin;
    }

    /** @return array<string, mixed>|null */
    public function next(): ?array
    {
        if ($this->closed) {
            return null;
        }
        $value = json_decode($this->message(), true, 16);

        return \is_array($value) ? $value : throw new RecordsRefused(self::DAMAGED);
    }

    public function bytes(): string
    {
        return $this->message();
    }

    /** Whether this path is the file that is read here, or the place where the operator put it: what lies there now is theirs too. */
    public function is(string $path): bool
    {
        return $this->path === PrivateFiles::resolve($path) || PrivateFiles::isOpened($this->stream, $path);
    }

    /** Deletes the file that was read. Another file that has its name now stays; so does a file that got a second name. */
    public function delete(): bool
    {
        return PrivateFiles::removeOpened($this->stream, $this->path);
    }

    public function closed(): bool
    {
        return $this->closed;
    }

    private static function text(mixed $value): string
    {
        return \is_string($value) ? $value : 'unknown';
    }

    private function message(): string
    {
        $prefix = unpack('N', str_pad($this->take(4), 4, "\0"));
        $length = \is_array($prefix) && \is_int($prefix[1]) ? $prefix[1] : 0;

        if ($length < SODIUM_CRYPTO_SECRETSTREAM_XCHACHA20POLY1305_ABYTES || $length > RecordFileWriter::MAX_MESSAGE) {
            throw new RecordsRefused(self::DAMAGED);
        }
        // The function moves the state on; written back so that it is seen as a change.
        $state = $this->state;
        $pulled = sodium_crypto_secretstream_xchacha20poly1305_pull($state, $this->take($length), $this->head);
        $this->state = $state;

        if (!\is_array($pulled)) {
            throw new RecordsRefused(self::DAMAGED);
        }

        if (SODIUM_CRYPTO_SECRETSTREAM_XCHACHA20POLY1305_TAG_FINAL === $pulled[1]) {
            $this->closed = true;

            if ('' !== (string) fread($this->stream, 1)) {
                throw new RecordsRefused(self::DAMAGED);
            }
        }

        return $pulled[0];
    }

    /** @param positive-int $length */
    private function take(int $length): string
    {
        $bytes = (string) stream_get_contents($this->stream, $length);

        return \strlen($bytes) === $length ? $bytes : throw new RecordsRefused(self::DAMAGED);
    }
}
