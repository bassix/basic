<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure\Backup;

/**
 * An archive of bin/backup.sh that only the holder of the private key can read (#2626). Layout: a fixed first line, a random stream key sealed
 * with the public key (crypto_box_seal), the header of the stream, one record with the name of the archive, then the archive in
 * records of 1 MiB. The last record carries the end tag and may be empty. Every record is authenticated in its order, so a changed,
 * exchanged, missing or added part is refused. Used by bin/backup-seal.php without the kernel and without an autoloader.
 *
 * It also has to run on the machine of a restore with its own PHP, so it uses nothing newer than PHP 8.0; constants with a type need 8.3.
 */
final class SealedArchive
{
    public const PUBLIC_PREFIX = 'backup-public:';
    public const PRIVATE_PREFIX = 'backup-private:';

    private const FIRST_LINE = "sealed-backup 1\n";
    private const RECORD = 1024 * 1024;
    private const NAME_RECORD = 256;
    private const END = 1024 * 1024; // the last bytes of a copy, which the host compares every day (bin/lib/backup-copy.sh)
    private const DAMAGED = 'the copy is damaged or incomplete';

    public static function createPrivateKey(): string
    {
        return self::PRIVATE_PREFIX . base64_encode(sodium_crypto_box_secretkey(sodium_crypto_box_keypair()));
    }

    public static function publicKeyOf(string $privateKey): string
    {
        return self::PUBLIC_PREFIX . base64_encode(sodium_crypto_box_publickey_from_secretkey(self::key($privateKey, self::PRIVATE_PREFIX)));
    }

    /**
     * The end mark is written only when everything that was read has the checksum. So a copy that opens is the archive that was checked, and
     * the host needs no way to read its own copies to know this.
     *
     * @param resource      $archive
     * @param resource      $sealed
     * @param string        $checksum SHA-256 of the archive
     * @param callable|null $seen     gets every part of the archive as it is encrypted
     *
     * @return array{int, string, string} how many bytes were written, their SHA-256 and the one of the last MiB of them: all of it known from the source,
     *                                    because the machine that keeps the copy is not trusted
     */
    public static function seal($archive, $sealed, string $publicKey, string $name, string $checksum, ?callable $seen = null): array
    {
        $recipient = self::key($publicKey, self::PUBLIC_PREFIX);
        self::checkName($name);
        $hash = hash_init('sha256');
        $written = 0;
        $end = '';
        $write = static function (string $bytes) use ($sealed, $hash, &$written, &$end): void {
            self::write($sealed, $bytes);
            hash_update($hash, $bytes);
            $written += \strlen($bytes);
            $end = substr($end . $bytes, -self::END);
        };
        $key = sodium_crypto_secretstream_xchacha20poly1305_keygen();
        [$state, $header] = sodium_crypto_secretstream_xchacha20poly1305_init_push($key);
        $write(self::FIRST_LINE . sodium_crypto_box_seal($key, $recipient) . $header);
        sodium_memzero($key);
        $write(sodium_crypto_secretstream_xchacha20poly1305_push($state, str_pad($name, self::NAME_RECORD), self::FIRST_LINE));

        $content = hash_init('sha256');

        do {
            $record = self::read($archive, self::RECORD);
            $last = \strlen($record) < self::RECORD;
            hash_update($content, $record);

            if (null !== $seen) {
                $seen($record);
            }

            if ($last && hash_final($content) !== $checksum) {
                throw new \RuntimeException('the archive changed while it was read, or was not read in full');
            }
            $write(sodium_crypto_secretstream_xchacha20poly1305_push($state, $record, '', $last
                ? SODIUM_CRYPTO_SECRETSTREAM_XCHACHA20POLY1305_TAG_FINAL
                : SODIUM_CRYPTO_SECRETSTREAM_XCHACHA20POLY1305_TAG_MESSAGE));
        } while (!$last);

        return [$written, hash_final($hash), hash('sha256', $end)];
    }

    /**
     * What was written before an exception is not the archive: the caller throws it away.
     *
     * @param resource $sealed
     * @param resource $archive
     *
     * @return array{string, string} the name of the archive as it was when the copy was made, and the SHA-256 of the copy: of the bytes that were
     *                               opened here, because a second look at the file can meet another one
     */
    public static function open($sealed, $archive, string $privateKey): array
    {
        $secret = self::key($privateKey, self::PRIVATE_PREFIX);
        $hash = hash_init('sha256');
        $read = static function (int $length) use ($sealed, $hash): string {
            $bytes = self::read($sealed, $length);
            hash_update($hash, $bytes);

            return $bytes;
        };

        if (self::FIRST_LINE !== $read(\strlen(self::FIRST_LINE))) {
            throw new \RuntimeException('this is no sealed backup');
        }
        $box = $read(SODIUM_CRYPTO_BOX_SEALBYTES + SODIUM_CRYPTO_SECRETSTREAM_XCHACHA20POLY1305_KEYBYTES);
        $header = $read(SODIUM_CRYPTO_SECRETSTREAM_XCHACHA20POLY1305_HEADERBYTES);

        if (SODIUM_CRYPTO_SECRETSTREAM_XCHACHA20POLY1305_HEADERBYTES !== \strlen($header)) {
            throw new \RuntimeException(self::DAMAGED);
        }
        $key = sodium_crypto_box_seal_open($box, sodium_crypto_box_keypair_from_secretkey_and_publickey($secret, sodium_crypto_box_publickey_from_secretkey($secret)));
        sodium_memzero($secret);

        if (false === $key) {
            throw new \RuntimeException('the private key does not belong to this copy, or its beginning is damaged');
        }
        $state = sodium_crypto_secretstream_xchacha20poly1305_init_pull($header, $key);
        sodium_memzero($key);
        [$name, $tag] = self::pull($state, $read(self::NAME_RECORD + SODIUM_CRYPTO_SECRETSTREAM_XCHACHA20POLY1305_ABYTES), self::FIRST_LINE);
        $name = rtrim($name, ' ');
        self::checkName($name); // everybody who has the public key can make a copy, with a path or a line end in it

        while (SODIUM_CRYPTO_SECRETSTREAM_XCHACHA20POLY1305_TAG_FINAL !== $tag) {
            [$record, $tag] = self::pull($state, $read(self::RECORD + SODIUM_CRYPTO_SECRETSTREAM_XCHACHA20POLY1305_ABYTES), '');
            self::write($archive, $record);
        }

        if ('' !== $read(1)) {
            throw new \RuntimeException(self::DAMAGED);
        }

        return [$name, hash_final($hash)];
    }

    private static function checkName(string $name): void
    {
        if (1 !== preg_match('/^(?!\.{1,2}$)[A-Za-z0-9_.-]{1,200}$/D', $name)) {
            throw new \RuntimeException('the name of the archive is not usable');
        }
    }

    /** @return array{string, int} */
    private static function pull(string &$state, string $record, string $context): array
    {
        $opened = \strlen($record) < SODIUM_CRYPTO_SECRETSTREAM_XCHACHA20POLY1305_ABYTES
            ? false
            : sodium_crypto_secretstream_xchacha20poly1305_pull($state, $record, $context);

        if (!\is_array($opened)) {
            throw new \RuntimeException(self::DAMAGED);
        }

        return [$opened[0], $opened[1]];
    }

    /** The message never holds the value: it could be the private key in the wrong place. */
    private static function key(string $value, string $prefix): string
    {
        $key = str_starts_with($value, $prefix) ? base64_decode(substr($value, \strlen($prefix)), true) : false;

        if (false === $key || SODIUM_CRYPTO_BOX_SECRETKEYBYTES !== \strlen($key)) {
            throw new \RuntimeException('a key that begins with ' . $prefix . ' is needed here');
        }

        return $key;
    }

    /**
     * @param resource $stream
     *
     * @return string shorter than asked only at the end: a pipe hands out less than a record at a time
     */
    private static function read($stream, int $length): string
    {
        $bytes = '';

        while (($missing = $length - \strlen($bytes)) > 0 && !feof($stream)) {
            $part = fread($stream, $missing);

            if (false === $part) {
                throw new \RuntimeException('reading failed');
            }
            $bytes .= $part;
        }

        return $bytes;
    }

    /** @param resource $stream */
    private static function write($stream, string $bytes): void
    {
        while ('' !== $bytes) {
            $written = @fwrite($stream, $bytes);

            if (false === $written || 0 === $written) {
                throw new \RuntimeException('writing failed (is the target full?)');
            }
            $bytes = substr($bytes, $written);
        }
    }
}
