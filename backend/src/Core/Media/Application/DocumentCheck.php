<?php

declare(strict_types=1);

namespace App\Core\Media\Application;

use App\Core\Media\Domain\DocumentProfile;

/**
 * Content check of ordinary documents (R-95-40, R-35-04), independent of any controller or storage so that other
 * features can reuse it (an attachment of a contact request, #1027). The file name and the declared type of a client
 * are never trusted: the detected content decides, and the extension may only confirm it.
 *
 * Document types and their extensions live in {@see DocumentProfile}; format checks live in {@see structure()}.
 */
final class DocumentCheck
{
    public const int BYTES = 20 * 1024 * 1024;

    /** Detected content type => public file extension, exposed through the application boundary. */
    public const array EXTENSIONS = DocumentProfile::EXTENSIONS;

    private const int TAIL = 4096;
    private const int ZIP_TAIL = 22 + 65535;

    /** True if the claimed extension belongs to a document type, so that the upload takes the document path. */
    public static function claims(string $extension): bool
    {
        return array_any(DocumentProfile::CLAIMED_EXTENSIONS, static fn (array $extensions): bool => in_array(strtolower($extension), $extensions, true));
    }

    /**
     * Cheap checks first: regular local file, size, then the first and last bytes, finally `finfo`. Nothing is
     * rendered or executed; gzip inspection reads only the first 512 inflated bytes, never archive entries.
     *
     * @return string the detected MIME type, a key of {@see DocumentProfile::EXTENSIONS}
     *
     * @throws DocumentRejected
     */
    public static function inspect(string $path, ?string $extension = null): string
    {
        if (!stream_is_local($path) || !is_file($path) || is_link($path)) {
            throw new DocumentRejected('A local document file is required.');
        }
        $bytes = filesize($path);

        if (false === $bytes || $bytes < 1) {
            throw new DocumentRejected('An empty document is not accepted.');
        }

        if ($bytes > self::BYTES) {
            throw new DocumentTooLarge('Document limits exceeded.');
        }
        $mime = self::structure($path, $bytes);
        $detected = @new \finfo(FILEINFO_MIME_TYPE)->file($path);

        if ('application/x-gzip' === $detected) {
            $detected = 'application/gzip';
        }

        if ($detected !== $mime || (null !== $extension && !in_array(strtolower($extension), DocumentProfile::CLAIMED_EXTENSIONS[$mime], true))) {
            throw new DocumentRejected('Unsupported document content.');
        }

        return $mime;
    }

    /** @return string the MIME type the structure claims */
    private static function structure(string $path, int $bytes): string
    {
        $handle = @fopen($path, 'rb');

        if (false === $handle) {
            throw new DocumentRejected('The document is unreadable.');
        }

        try {
            $head = fread($handle, 8);
            $tailBytes = is_string($head) && str_starts_with($head, "PK\x03\x04") ? self::ZIP_TAIL : self::TAIL;
            fseek($handle, max(0, $bytes - $tailBytes));
            $tail = fread($handle, $tailBytes);
        } finally {
            fclose($handle);
        }

        // PDF: the header at byte 0 (readers tolerate leading junk, which is what polyglots rely on) and the trailer of a complete file.
        if (is_string($head) && is_string($tail) && 1 === preg_match('/^%PDF-[12]\.\d/D', $head) && str_contains($tail, 'startxref') && str_contains($tail, '%%EOF')) {
            return 'application/pdf';
        }

        if (is_string($head) && is_string($tail)) {
            $gzip = str_starts_with($head, "\x1f\x8b\x08");
            $zip = str_starts_with($head, "PK\x03\x04");

            if ($gzip && $bytes >= 18 && 0 === (ord($head[3]) & 0xE0) && self::tarHeader($path)) {
                return 'application/gzip';
            }

            if ($zip && self::zipTrailer($tail)) {
                return 'application/zip';
            }
        }

        throw new DocumentRejected('Unsupported document content.');
    }

    /** The end record may have a comment of up to 65535 bytes, which can itself contain the signature. */
    private static function zipTrailer(string $tail): bool
    {
        $length = strlen($tail);

        for ($offset = 0; false !== ($end = strpos($tail, "PK\x05\x06", $offset)); $offset = $end + 4) {
            if ($length - $end < 22) {
                return false;
            }
            $commentBytes = ord($tail[$end + 20]) + (ord($tail[$end + 21]) << 8);

            if ($length - $end === 22 + $commentBytes) {
                return true;
            }
        }

        return false;
    }

    /** Read only a tar header from the gzip stream. Never extract, enumerate or inflate the remaining content. */
    private static function tarHeader(string $path): bool
    {
        $handle = @gzopen($path, 'rb');

        if (false === $handle) {
            return false;
        }

        try {
            $header = @gzread($handle, 512);
        } finally {
            gzclose($handle);
        }

        if (!is_string($header) || 512 !== strlen($header) || !in_array(substr($header, 257, 6), ["ustar\0", 'ustar '], true)) {
            return false;
        }
        $checksum = trim(substr($header, 148, 8), "\0 ");

        if (1 !== preg_match('/^[0-7]{1,8}$/D', $checksum)) {
            return false;
        }
        $sum = 0;

        for ($index = 0; $index < 512; ++$index) {
            $sum += $index >= 148 && $index < 156 ? 32 : ord($header[$index]);
        }

        return $sum === octdec($checksum);
    }
}
