<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure\Backup;

/**
 * Takes single files out of a tar.gz of bin/backup.sh while its bytes pass by (#2626). bin/backup-seal.php looks at the lists of erasures in this way: in
 * exactly the bytes that it encrypts, and in one pass over an archive that can be larger than the memory and the free disk.
 *
 * That a file is not in the archive is an answer only when everything was read, up to the end of the tar and of the gzip. Whatever this class does not
 * know, or finds twice, is an error and never "not there". It knows what GNU tar, BusyBox and the tar of a Mac write for files and folders. It is made for
 * the archives of bin/backup.sh, and does not read a file with holes as a tar does: a restore compares every file with the manifest.
 *
 * Like SealedArchive it runs without the kernel and without an autoloader. Only the host needs it, never the machine that opens a copy.
 */
final class ArchivedFiles
{
    private const BLOCK = 512;
    private const PIECE = 1024; // compressed bytes at a time: a file of zeros becomes a thousand times larger
    private const LONGEST_DESCRIPTION = 1024 * 1024;

    private readonly \InflateContext $gzip;
    private int $fed = 0;
    private bool $tarEnded = false;
    private string $header = '';
    private int $left = 0;
    private int $padding = 0;
    private string $kind = '';
    private string $description = '';

    /** @var array<string, string> what an entry before the next file says about it: path and size */
    private array $next = [];

    /** @var resource|null */
    private $target;

    /** @var array<string, resource> */
    private array $found = [];

    /**
     * @param list<string>                        $wanted
     * @param array<string, \Closure(): resource> $streams destinations owned by the caller, opened only for files present
     */
    public function __construct(private readonly array $wanted, private readonly array $streams = [])
    {
        $gzip = inflate_init(\ZLIB_ENCODING_GZIP);

        if (false === $gzip) {
            throw new \RuntimeException('zlib is not usable');
        }
        $this->gzip = $gzip;
    }

    /** @param string $bytes the next part of the archive, of any length */
    public function add(string $bytes): void
    {
        for ($from = 0, $length = \strlen($bytes); $from < $length; $from += self::PIECE) {
            $piece = substr($bytes, $from, self::PIECE);

            if ($this->gzipEnded()) {
                throw $this->unreadable('something lies behind its end');
            }
            $plain = @inflate_add($this->gzip, $piece);
            $this->fed += \strlen($piece);

            if (false === $plain) {
                throw $this->unreadable('it is damaged');
            }

            if ($this->gzipEnded() && inflate_get_read_len($this->gzip) < $this->fed) {
                throw $this->unreadable('something lies behind its end');
            }
            $this->read($plain);
        }
    }

    /** @return array<string, resource> the wanted files without a streaming destination that are in the archive, each one at its beginning */
    public function finish(): array
    {
        if (!$this->tarEnded || !$this->gzipEnded()) {
            throw $this->unreadable('it is cut off');
        }

        $files = array_diff_key($this->found, $this->streams);

        foreach ($files as $file) {
            if (!fflush($file) || !rewind($file)) {
                throw new \RuntimeException('a list of the archive cannot be written to a temporary file');
            }
        }

        return $files;
    }

    /** @phpstan-impure */
    private function gzipEnded(): bool
    {
        return \ZLIB_STREAM_END === inflate_get_status($this->gzip);
    }

    private function read(string $plain): void
    {
        for ($from = 0, $length = \strlen($plain); $from < $length;) {
            if ($this->tarEnded) { // the rest is only there to fill the last block of a tape
                if (strspn($plain, "\0", $from) !== $length - $from) {
                    throw $this->unreadable('something lies behind its end');
                }

                return;
            }

            if ($this->left > 0) {
                $part = min($this->left, $length - $from);
                $this->content($plain, $from, $part);
                $this->left -= $part;
                $from += $part;

                if (0 === $this->left) {
                    $this->contentEnds();
                }

                continue;
            }

            if ($this->padding > 0) {
                $part = min($this->padding, $length - $from);
                $this->padding -= $part;
                $from += $part;

                continue;
            }
            $part = min(self::BLOCK - \strlen($this->header), $length - $from);
            $this->header .= substr($plain, $from, $part);
            $from += $part;

            if (self::BLOCK === \strlen($this->header)) {
                $header = $this->header;
                $this->header = '';
                $this->entry($header);
            }
        }
    }

    private function entry(string $header): void
    {
        if (str_repeat("\0", self::BLOCK) === $header) {
            $this->tarEnded = true;

            if ([] !== $this->next) {
                throw $this->unreadable('an entry without its file');
            }

            return;
        }
        $sum = array_sum((array) unpack('C*', substr_replace($header, str_repeat(' ', 8), 148, 8)));

        if ($sum !== $this->number(substr($header, 148, 8))) {
            throw $this->unreadable('a header is damaged');
        }
        $this->kind = $header[156];
        $size = $this->number(substr($header, 124, 12));

        if (\in_array($this->kind, ['L', 'K', 'x'], true)) { // about the next file, and no file
            if ($size > self::LONGEST_DESCRIPTION) {
                throw $this->unreadable('a description is too long');
            }
            $this->description = '';
        } else {
            if (!\in_array($this->kind, ['0', "\0", '7', '5'], true)) {
                throw $this->unreadable('it holds something that is neither a file nor a folder');
            }
            $size = isset($this->next['size']) ? $this->decimal($this->next['size']) : $size;

            if ('5' === $this->kind && 0 !== $size) { // a tar reads the next entry there
                throw $this->unreadable('a folder has a content');
            }
            $this->file($this->next['GNU.sparse.name'] ?? $this->next['path'] ?? $this->name($header), $size);
            $this->next = [];
        }
        $this->left = $size;
        $this->padding = (self::BLOCK - $size % self::BLOCK) % self::BLOCK;

        if (0 === $size) {
            $this->contentEnds();
        }
    }

    private function file(string $name, int $size): void
    {
        $given = $name;
        $name = (string) preg_replace('~^(\./+)+~', '', '5' === $this->kind ? rtrim($name, '/') : $name);

        // A second way to write the name of a list would hide it here, and a restore would find it.
        if (str_starts_with($given, '/') || str_contains($given, "\0") || ([] !== array_intersect(['', '.', '..'], explode('/', $name)) && ('5' !== $this->kind || !\in_array($name, ['', '.'], true)))) {
            throw $this->unreadable('a name in it is not plain');
        }

        if (!\in_array($name, $this->wanted, true)) {
            return;
        }

        if ('5' === $this->kind || isset($this->found[$name])) {
            throw $this->unreadable("{$name} is a folder, or in it twice");
        }

        if ('db/recovery.json' === $name && $size > 4096) {
            throw $this->unreadable('the recovery metadata is too large');
        }
        $file = isset($this->streams[$name]) ? ($this->streams[$name])() : ('db/recovery.json' === $name ? fopen('php://memory', 'w+b') : tmpfile());

        if (false === $file) {
            throw new \RuntimeException('no temporary file can be made');
        }
        $this->found[$name] = $this->target = $file;
    }

    private function content(string $plain, int $from, int $length): void
    {
        if (\in_array($this->kind, ['L', 'K', 'x'], true)) {
            $this->description .= substr($plain, $from, $length);
        } elseif (null !== $this->target) {
            while ($length > 0) {
                $written = fwrite($this->target, substr($plain, $from, $length));

                if (false === $written || 0 === $written) {
                    throw new \RuntimeException('a list of the archive cannot be written');
                }
                $from += $written;
                $length -= $written;
            }
        }
    }

    private function contentEnds(): void
    {
        $this->target = null;

        if ('L' === $this->kind) {
            $this->next['path'] = rtrim($this->description, "\0");
        } elseif ('x' === $this->kind) {
            for ($rest = $this->description; '' !== $rest; $rest = substr($rest, $length)) { // "<length> <key>=<value>\n"
                $length = 1 === preg_match('/^([1-9][0-9]{0,8}) ([^=]+)=/', $rest, $record) ? (int) $record[1] : 0;

                if (0 === $length || \strlen($rest) < $length || "\n" !== $rest[$length - 1]) {
                    throw $this->unreadable('a description is damaged');
                }

                if (\in_array($record[2], ['path', 'size', 'GNU.sparse.name'], true)) {
                    $this->next[$record[2]] = substr($rest, \strlen($record[0]), $length - \strlen($record[0]) - 1);
                }
            }
        }
    }

    private function name(string $header): string
    {
        $name = explode("\0", substr($header, 0, 100))[0];
        $prefix = "ustar\0" === substr($header, 257, 6) ? explode("\0", substr($header, 345, 155))[0] : '';

        return '' === $prefix ? $name : $prefix . '/' . $name;
    }

    /** Octal digits, or for a file of more than 8 GiB the bytes of the number behind a first bit that is set. */
    private function number(string $field): int
    {
        if (0 !== (\ord($field[0]) & 0x80)) {
            $number = \ord($field[0]) & 0x7F;

            for ($at = 1, $end = \strlen($field); $at < $end; ++$at) {
                if ($number > \PHP_INT_MAX >> 9) {
                    throw $this->unreadable('a header is damaged');
                }
                $number = $number * 256 + \ord($field[$at]);
            }

            return $number;
        }
        $digits = trim($field, " \0");

        if (1 !== preg_match('/^[0-7]{0,12}$/D', $digits)) {
            throw $this->unreadable('a header is damaged');
        }

        return (int) octdec($digits);
    }

    private function decimal(string $size): int
    {
        return 1 === preg_match('/^[0-9]{1,18}$/D', $size) ? (int) $size : throw $this->unreadable('a header is damaged');
    }

    private function unreadable(string $why): \RuntimeException
    {
        return new \RuntimeException("the archive cannot be read to its end ({$why}), so nobody knows the lists of erasures in it; make a new backup");
    }
}
