<?php

declare(strict_types=1);

namespace App\Tests\Support;

/** Small genuine archives built in memory, without archive readers or generated binary fixtures. */
final class ArchiveDocuments
{
    public static function tarGzip(): string
    {
        $content = 'ARCHIVE_CANARY';
        $header = pack('a100a8a8a8a12a12a8a1a100a6a2', 'download.txt', '0000644', '0000000', '0000000', sprintf('%011o', strlen($content)), '00000000000', str_repeat(' ', 8), '0', '', 'ustar', '00');
        $header = str_pad($header, 512, "\0");
        $checksum = 0;

        for ($index = 0; $index < 512; ++$index) {
            $checksum += ord($header[$index]);
        }
        $header = substr_replace($header, sprintf('%06o', $checksum) . "\0 ", 148, 8);

        $gzip = gzencode($header . str_pad($content, 512, "\0") . str_repeat("\0", 1024));

        return false === $gzip ? throw new \RuntimeException('Cannot create gzip fixture.') : $gzip;
    }

    public static function zip(string $comment = ''): string
    {
        $name = 'download.txt';
        $content = 'ARCHIVE_CANARY';
        $crc = crc32($content);
        $size = strlen($content);
        $local = "PK\x03\x04" . pack('vvvvvVVVvv', 20, 0, 0, 0, 33, $crc, $size, $size, strlen($name), 0) . $name . $content;
        $directory = "PK\x01\x02" . pack('vvvvvvVVVvvvvvVV', 20, 20, 0, 0, 0, 33, $crc, $size, $size, strlen($name), 0, 0, 0, 0, 0, 0) . $name;

        return $local . $directory . "PK\x05\x06" . pack('vvvvVVv', 0, 0, 1, 1, strlen($directory), strlen($local), strlen($comment)) . $comment;
    }
}
