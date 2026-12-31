<?php

declare(strict_types=1);

namespace App\Core\Fixtures;

use App\Core\Blog\Domain\BlogContent;

/**
 * Small, deterministic downloads from bounded plain-text sources. No shell, extraction or archive enumeration.
 *
 * @phpstan-type Archive array{files: array<string, string>, titles: array<string, string>, fileName: ?string}
 */
final class DemoArchives
{
    /** @return array<string, Archive> */
    public static function read(string $directory, mixed $rows): array
    {
        if (!\is_array($rows) || !array_is_list($rows) || \count($rows) > 10) {
            throw new \InvalidArgumentException('Invalid demo archives.');
        }
        $archives = [];
        $root = realpath($directory);

        foreach ($rows as $row) {
            if (!\is_array($row)) {
                throw new \InvalidArgumentException('Invalid demo archive entry.');
            }
            $id = $row['id'] ?? null;

            if (!\is_string($id) || \strlen($id) > 80 || 1 !== preg_match('/^[a-z0-9]+(?:-[a-z0-9]+)*$/D', $id) || isset($archives[$id])) {
                throw new \InvalidArgumentException('Invalid demo archive ID.');
            }
            $titles = $row['titles'] ?? null;

            if (!\is_array($titles) || [] !== array_diff(BlogContent::LOCALES, array_keys($titles)) || [] !== array_diff(array_keys($titles), BlogContent::LOCALES)) {
                throw new \InvalidArgumentException('A demo archive needs titles in all seven languages.');
            }

            $localized = [];

            foreach ($titles as $locale => $title) {
                if (!\is_string($locale) || !\is_string($title) || !mb_check_encoding($title, 'UTF-8') || '' === trim($title) || mb_strlen($title) > 200 || 1 === preg_match('/[\p{Cc}\p{Cf}]/u', $title)) {
                    throw new \InvalidArgumentException('Invalid demo archive title.');
                }
                $localized[$locale] = $title;
            }
            $folder = $directory . '/examples/' . $id;

            if (is_link($directory . '/examples') || is_link($folder) || false === $root || !is_dir($folder) || !str_starts_with((string) realpath($folder), $root . \DIRECTORY_SEPARATOR)) {
                throw new \InvalidArgumentException('Invalid demo archive source folder.');
            }
            $files = [];
            $total = 0;

            foreach (new \DirectoryIterator($folder) as $entry) {
                if ($entry->isDot()) {
                    continue;
                }
                $name = $entry->getFilename();

                if ($entry->isLink() || !$entry->isFile() || 1 !== preg_match('/^[A-Za-z0-9_-]{1,60}\.(?:php|ts|yaml|sh|json|md|conf|html)$/D', $name) || $entry->getSize() > 65536 || \count($files) >= 20) {
                    throw new \InvalidArgumentException('Invalid demo archive text source.');
                }
                $text = file_get_contents($entry->getPathname(), false, null, 0, 65537);

                if (false === $text || \strlen($text) > 65536 || !mb_check_encoding($text, 'UTF-8') || 1 === preg_match('/[\x00-\x08\x0b\x0c\x0e-\x1f]/', $text)) {
                    throw new \InvalidArgumentException('A demo archive source must be small UTF-8 text.');
                }
                $total += \strlen($text);

                if ($total > 262144) {
                    throw new \InvalidArgumentException('Demo archive sources exceed the size limit.');
                }
                $files[$name] = $text;
            }

            if ([] === $files) {
                throw new \InvalidArgumentException('A demo archive needs at least one source file.');
            }
            ksort($files);
            // Optional: the name of the download in its public address (#2596). Without it the release takes the title.
            $archives[$id] = ['files' => $files, 'titles' => $localized, 'fileName' => DemoSet::fileName($row['fileName'] ?? null)];
        }

        return $archives;
    }

    /** A POSIX ustar stream with fixed metadata, gzip-compressed; identical sources produce identical bytes.
     * @param array<string, string> $files */
    public static function bytes(array $files): string
    {
        $tar = '';

        foreach ($files as $name => $text) {
            $header = pack('a100a8a8a8a12a12a8a1a100a6a2a32a32a8a8a155a12', $name, "0000644\0", "0000000\0", "0000000\0", \sprintf('%011o', \strlen($text)) . "\0", "00000000000\0", '        ', '0', '', "ustar\0", '00', '', '', '', '', '', '');
            $headerBytes = unpack('C*', $header);
            $checksum = array_sum(false === $headerBytes ? [] : $headerBytes);
            $header = substr_replace($header, \sprintf('%06o', $checksum) . "\0 ", 148, 8);
            $tar .= $header . $text . str_repeat("\0", (512 - \strlen($text) % 512) % 512);
        }

        $compressed = gzencode($tar . str_repeat("\0", 1024), 9);

        return false === $compressed ? throw new \RuntimeException('Could not build the demo archive.') : $compressed;
    }
}
