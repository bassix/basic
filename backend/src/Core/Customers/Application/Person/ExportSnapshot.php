<?php

declare(strict_types=1);

namespace App\Core\Customers\Application\Person;

use App\Core\Shared\Application\LockFile;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;

/** One private temporary file per download. Only the completed JSON leaves the customer lock. */
final class ExportSnapshot
{
    private const int SLOTS = 2;
    private const int LIMIT = 128 * 1024 * 1024;
    private const int RESERVE = 2 * 1024 * 1024 * 1024;

    // Match the escaping of Symfony's default JSON response.
    private const int OPTIONS = \JSON_THROW_ON_ERROR|\JSON_HEX_TAG|\JSON_HEX_APOS|\JSON_HEX_AMP|\JSON_HEX_QUOT;

    private string $buffer = '';
    private int $bytes = 0;

    /**
     * @param resource                  $file
     * @param resource                  $slot
     * @param \Closure(): (float|false) $freeSpace
     */
    private function __construct(private $file, private $slot, private readonly \Closure $freeSpace)
    {
    }

    /**
     * @param array<string, mixed>       $data
     * @param ?\Closure(): (float|false) $freeSpace
     */
    public static function capture(array $data, string $directory, ?\Closure $freeSpace = null): self
    {
        // The PHP container has only 64 MiB in /tmp. Use its private data volume.
        if (!is_dir($directory) && !@mkdir($directory, 0700, true) && !is_dir($directory)) {
            throw new Rejected(Rejection::StoreUnavailable);
        }
        $slot = self::claim($directory);
        $file = false;

        try {
            $path = $directory . '/' . bin2hex(random_bytes(16));
            $file = @fopen($path, 'x+b');

            // Remove the name before writing any personal data, even if the worker later dies.
            if (false === $file || !@unlink($path)) {
                throw new Rejected(Rejection::StoreUnavailable);
            }
            $snapshot = new self($file, $slot, $freeSpace ?? static fn (): float|false => @disk_free_space($directory));
            $snapshot->encode($data);
            $snapshot->flush();

            if (!@fflush($file) || !rewind($file)) {
                throw new Rejected(Rejection::StoreUnavailable);
            }

            return $snapshot;
        } catch (\Throwable $failure) {
            if (false !== $file) {
                fclose($file);
            }
            fclose($slot);

            throw $failure;
        }
    }

    public function send(): void
    {
        try {
            // fpassthru can pass the whole file to a PHP output buffer in one write.
            for ($left = $this->bytes; $left > 0; $left -= \strlen($chunk)) {
                $chunk = fread($this->file, min(65536, $left));

                if (false === $chunk || '' === $chunk) {
                    throw new \RuntimeException('Incomplete customer export.');
                }
                echo $chunk;
            }
        } finally {
            fclose($this->file);
            fclose($this->slot);
        }
    }

    /** @return resource */
    private static function claim(string $directory): mixed
    {
        // Keep the lock files in place so every worker locks the same inodes, including during delivery.
        for ($i = 0; $i < self::SLOTS; ++$i) {
            $slot = LockFile::open($directory . '/.' . $i . '.lock');

            if (false !== $slot) {
                if (flock($slot, \LOCK_EX|\LOCK_NB)) {
                    return $slot;
                }
                fclose($slot);
            }
        }

        throw new Rejected(Rejection::StoreUnavailable);
    }

    private function encode(mixed $value): void
    {
        if (!is_iterable($value)) {
            $this->buffer .= json_encode($value, self::OPTIONS);

            return;
        }

        $start = $this->bytes + \strlen($this->buffer);
        $first = true;
        $next = 0;
        $hasIndex = false;
        $map = false;
        $seen = [];
        $budget = 65536;

        foreach ($value as $key => $item) {
            // Arrays already have unique keys. Only a provider can reassign a field.
            if ($value instanceof \Traversable && \is_string($key) && (string) $next !== $key) {
                $index = (string) (int) $key === $key;
                $possible = $index ? $hasIndex && (int) $key < $next : ($budget < 0 || isset($seen[$key]));

                if (!$index && !$possible) {
                    // Bound the lookup cache even for a provider with many distinct names.
                    $budget -= 64 + \strlen($key);

                    if ($budget >= 0) {
                        $seen[$key] = true;
                    }
                }

                if (!$first && $possible && $this->replace($start, $map, $key, $item)) {
                    continue;
                }
            }

            // Numeric keys append even when a generator restarts its numbering.
            if (!\is_string($key) || (string) $next === $key) {
                $key = $next++;
                $hasIndex = true;
            } else {
                if (!$map && !$first) {
                    $this->promoteList($start, $next);
                }
                $map = true;

                // The first integer key sets the append position even if negative or preceded by names.
                if ((string) (int) $key === $key && (!$hasIndex || (int) $key >= $next)) {
                    $next = (int) $key + 1;
                    $hasIndex = true;
                }
            }

            if ($first) {
                $this->buffer .= $map ? '{' : '[';
                $first = false;
            } else {
                $this->buffer .= ',';
            }

            if ($map) {
                $this->buffer .= json_encode((string) $key, self::OPTIONS) . ':';
            }
            $this->encode($item);

            if (\strlen($this->buffer) >= 65536) {
                $this->flush();
            }
        }
        $this->buffer .= $first ? '[]' : ($map ? '}' : ']');
    }

    // Find the old value in this container only. JSON_HEX_QUOT leaves only structural quotes.
    private function replace(int $start, bool $map, string $key, mixed $item): bool
    {
        $this->flush();
        $prefix = $map ? json_encode($key, self::OPTIONS) . ':' : '';
        $length = \strlen($prefix);
        $field = $start + 1;

        foreach ($this->boundaries($field) as $index => $end) {
            $found = $map
                ? $end - $field > $length && $this->read($field, $length) === $prefix
                : (string) $index === $key;

            if ($found) {
                $this->overwrite($field + $length, $end, $item);

                return true;
            }
            $field = $end + 1;
        }
        $this->seek($this->bytes);

        return false;
    }

    /** @return \Generator<int, int> */
    private function boundaries(int $offset): \Generator
    {
        $depth = 0;
        $quoted = false;

        while ($offset < $this->bytes) {
            $length = min(65536, $this->bytes - $offset);
            $chunk = $this->read($offset, $length);

            for ($i = 0; $i < $length; ++$i) {
                $char = $chunk[$i];

                if ('"' === $char) {
                    $quoted = !$quoted;
                } elseif (!$quoted) {
                    if ('[' === $char || '{' === $char) {
                        ++$depth;
                    } elseif (']' === $char || '}' === $char) {
                        --$depth;
                    } elseif (0 === $depth && ',' === $char) {
                        yield $offset + $i;
                    }
                }
            }
            $offset += $length;
        }

        yield $this->bytes;
    }

    private function overwrite(int $start, int $end, mixed $item): void
    {
        // Close the gap before encoding so the discarded value no longer counts against the limit.
        $write = $start;

        while ($end < $this->bytes) {
            $length = min(65536, $this->bytes - $end);
            $chunk = $this->read($end, $length);
            $this->seek($write);
            $this->write($chunk);
            $write += $length;
            $end += $length;
        }

        if ($write < 0 || !@ftruncate($this->file, $write)) {
            throw new Rejected(Rejection::StoreUnavailable);
        }
        $this->bytes = $write;
        $this->seek($write);
        $this->encode($item);

        if ($start !== $write) {
            // Rotate [following fields][replacement] in place, preserving insertion order.
            $this->flush();
            $this->reverse($start, $write);
            $this->reverse($write, $this->bytes);
            $this->reverse($start, $this->bytes);
            $this->seek($this->bytes);
        }
    }

    private function reverse(int $left, int $right): void
    {
        while ($right - $left > 1) {
            $length = min(65536, intdiv($right - $left, 2));
            $right -= $length;
            $first = $this->read($left, $length);
            $last = $this->read($right, $length);
            $this->seek($left);
            $this->write(strrev($last));
            $this->seek($right);
            $this->write(strrev($first));
            $left += $length;
        }
    }

    private function read(int $offset, int $length): string
    {
        if ($length < 1) {
            throw new Rejected(Rejection::StoreUnavailable);
        }
        $this->seek($offset);
        $chunk = fread($this->file, $length);

        if (false === $chunk || \strlen($chunk) !== $length) {
            throw new Rejected(Rejection::StoreUnavailable);
        }

        return $chunk;
    }

    // A one-shot provider can yield its first named field after a long numeric prefix.
    // Expand that prefix backwards in the same file so unread bytes are never overwritten.
    private function promoteList(int $start, int $count): void
    {
        $this->flush();
        $read = $this->bytes;
        // Each added key costs its decimal digits, two quotes and a colon.
        $this->bytes += 4 * $count;

        for ($power = 10; $power < $count; $power *= 10) {
            $this->bytes += $count - $power;
        }

        if ($this->bytes > self::LIMIT) {
            throw new Rejected(Rejection::StoreUnavailable);
        }

        $write = $this->bytes;
        $depth = 0;
        $quoted = false;

        while (($remaining = $read - $start) > 0) {
            $length = min(65536, $remaining);
            $read -= $length;
            $chunk = $this->read($read, $length);

            $reverse = '';

            for ($i = $length - 1; $i >= 0; --$i) {
                $char = $chunk[$i];

                // JSON_HEX_QUOT escapes every quote inside a string as \u0022.
                if ('"' === $char) {
                    $quoted = !$quoted;
                } elseif (!$quoted) {
                    if ($read + $i === $start || (',' === $char && 0 === $depth)) {
                        $reverse .= ':"' . strrev((string) --$count) . '"';
                        $char = 0 === $count ? '{' : ',';
                    } elseif (']' === $char || '}' === $char) {
                        ++$depth;
                    } elseif ('[' === $char || '{' === $char) {
                        --$depth;
                    }
                }
                $reverse .= $char;
            }
            $write -= \strlen($reverse);
            $this->seek($write);
            $this->write(strrev($reverse));
        }
        $this->seek($this->bytes);
    }

    private function seek(int $offset): void
    {
        if (0 !== fseek($this->file, $offset)) {
            throw new Rejected(Rejection::StoreUnavailable);
        }
    }

    private function flush(): void
    {
        $length = \strlen($this->buffer);

        if ($length > self::LIMIT - $this->bytes) {
            throw new Rejected(Rejection::StoreUnavailable);
        }
        $this->write($this->buffer);
        $this->bytes += $length;
        $this->buffer = '';
    }

    private function write(string $data): void
    {
        // A concurrent writer may have checked the same free space. Allow for its entire slot.
        $length = \strlen($data);
        $free = ($this->freeSpace)();

        if (false === $free || $free < self::RESERVE + (self::SLOTS - 1) * self::LIMIT + $length
            || $length !== @fwrite($this->file, $data)) {
            throw new Rejected(Rejection::StoreUnavailable);
        }
    }
}
