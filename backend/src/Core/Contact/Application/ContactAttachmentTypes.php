<?php

declare(strict_types=1);

namespace App\Core\Contact\Application;

use App\Core\Media\Application\DocumentCheck;
use App\Core\Media\Application\DocumentRejected;
use App\Core\Media\Application\DocumentTooLarge;

/**
 * The starter-maintained allowlist of document types a build-out may enable for contact attachments (#1160), each with
 * its own content check (R-95-40). The file name and the declared type of a client are never trusted: the structure of the
 * bytes decides, `finfo` must not contradict it, and the extension only confirms it. Nothing is decoded, rendered,
 * converted or executed; the OOXML check reads two kinds of small entries of the ZIP directory and nothing else.
 *
 * Never on this list, and never to be added without a content check of its own: executables, scripts, HTML, SVG, generic
 * archives, macro-enabled Office files. A build-out lists a subset in `app.contact.attachments.types`; an unknown entry
 * fails the container build ({@see \App\Core\Contact\Infrastructure\DependencyInjection\ContactAttachmentTypesPass}).
 */
final class ContactAttachmentTypes
{
    /** extension => the MIME type that is stored and sent with the download. */
    public const array MIME = [
        'pdf'  => 'application/pdf',
        'xlsx' => 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'docx' => 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'dwg'  => 'image/vnd.dwg',
        'dxf'  => 'image/vnd.dxf',
    ];

    public const int ZIP_ENTRIES = 1000;
    public const int ZIP_ENTRY_BYTES = 100 * 1024 * 1024;
    public const int ZIP_TOTAL_BYTES = 250 * 1024 * 1024;
    public const int ZIP_NAME_BYTES = 260;

    /** What `finfo` may call a valid file of the type (libmagic versions differ); anything else, HTML and executables above all, is refused. */
    private const array DETECTED = [
        'xlsx' => ['application/zip', 'application/octet-stream', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
        'docx' => ['application/zip', 'application/octet-stream', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
        'dwg'  => ['image/vnd.dwg', 'image/x-dwg', 'application/acad', 'application/x-dwg', 'application/octet-stream'],
        'dxf'  => ['image/vnd.dxf', 'image/x-dxf', 'application/dxf', 'application/x-dxf', 'text/plain'],
    ];

    /** The main part every genuine file of the type declares in `[Content_Types].xml`. */
    private const array MAIN_PART = [
        'xlsx' => 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml',
        'docx' => 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml',
    ];
    private const int XML_BYTES = 1024 * 1024;
    private const int DWG_MIN = 256;
    private const int HEAD = 4096;

    /** Entries that carry code, ActiveX, embedded objects or links to other files: refused wherever they sit. */
    private const string REFUSED_ENTRY = '~(^|/)(vbaProject[^/]*|vbaData\.xml|[^/]*\.(exe|dll|js|vbs|bat|cmd|ps1|sh|html?))$|(^|/)(activeX|embeddings|externalLinks|macrosheets|dialogsheets)/~i';

    /** Relationship types (the last segment, lowercase) that pull code, templates, objects, packages or foreign content in. */
    private const string REFUSED_RELATION = '~^(attachedtemplate|oleobject|package|afchunk|control|subdocument|frame|externallink.*|.*macro.*|.*vba.*|.*activex.*)$~';

    /** Content types (lowercase) of macros, VBA, ActiveX and embedded objects, in a Default or an Override. */
    private const string REFUSED_TYPE = '~macroenabled|vbaproject|vba|activex|\.macro|oleobject|\.package|ms-office\.(control|vba)~';

    /** The real bytes of all inspected package parts together, and the most parts looked at. */
    private const int XML_TOTAL_BYTES = 4 * 1024 * 1024;
    private const int XML_PARTS = 64;

    public static function known(string $extension): bool
    {
        return isset(self::MIME[strtolower($extension)]);
    }

    /** The extension of a stored MIME type, `bin` for one this list does not know. */
    public static function extensionOf(string $mime): string
    {
        $extension = array_search($mime, self::MIME, true);

        return \is_string($extension) ? $extension : 'bin';
    }

    /**
     * @return string the MIME type of the type
     *
     * @throws DocumentRejected
     */
    public static function inspect(string $path, string $extension): string
    {
        $extension = strtolower($extension);

        if (!self::known($extension)) {
            throw new DocumentRejected('Unsupported document content.');
        }

        if ('pdf' === $extension) {
            return DocumentCheck::inspect($path, 'pdf');
        }

        if (!stream_is_local($path) || !is_file($path) || is_link($path)) {
            throw new DocumentRejected('A local document file is required.');
        }
        $bytes = filesize($path);

        if (false === $bytes || $bytes < 1) {
            throw new DocumentRejected('An empty document is not accepted.');
        }

        if ($bytes > DocumentCheck::BYTES) {
            throw new DocumentTooLarge('Document limits exceeded.');
        }

        match ($extension) {
            'xlsx', 'docx' => self::ooxml($path, $extension),
            'dwg'          => self::dwg($path, $bytes),
            default        => self::dxf($path, $bytes),
        };

        if (!\in_array(@new \finfo(\FILEINFO_MIME_TYPE)->file($path), self::DETECTED[$extension], true)) {
            throw new DocumentRejected('Unsupported document content.');
        }

        return self::MIME[$extension];
    }

    private static function ooxml(string $path, string $extension): void
    {
        if (!class_exists(\ZipArchive::class) || !class_exists(\DOMDocument::class)) {
            throw new DocumentRejected('Office documents are not available on this server.');
        }

        if ("PK\x03\x04" !== self::read($path, 0, 4)) {
            throw self::reject('zip');
        }
        $zip = new \ZipArchive();

        if (true !== $zip->open($path, \ZipArchive::RDONLY|\ZipArchive::CHECKCONS)) {
            throw self::reject('zip');
        }

        try {
            $count = $zip->count();

            if ($count < 1 || $count > self::ZIP_ENTRIES) {
                throw self::reject('entries');
            }
            $total = 0;
            $seen = [];
            $parts = [];

            for ($index = 0; $index < $count; ++$index) {
                $stat = $zip->statIndex($index);

                if (false === $stat) {
                    throw self::reject('zip');
                }
                $name = (string) $stat['name'];
                $size = (int) $stat['size'];
                // Part names are case-insensitive (ECMA-376 part 2): every check below works on the lowercase name.
                $key = strtolower($name);
                $total += $size;

                if (!self::safeName($name)) {
                    throw self::reject('name');
                }

                if (isset($seen[$key])) {
                    throw self::reject('duplicate');
                }

                if ($size > self::ZIP_ENTRY_BYTES || $total > self::ZIP_TOTAL_BYTES) {
                    throw self::reject('size');
                }

                if (1 === preg_match(self::REFUSED_ENTRY, $name)) {
                    throw self::reject('entry');
                }
                $seen[$key] = true;

                if ('[content_types].xml' === $key || str_ends_with($key, '.rels')) {
                    $parts[$key] = $index;
                }
            }

            if (!isset($parts['[content_types].xml'], $parts['_rels/.rels'])) {
                throw self::reject('package');
            }

            if (\count($parts) > self::XML_PARTS) {
                throw self::reject('xml-count');
            }
            // The relationships of the package first (they name the main part), then the content types, then the rest; one
            // part at a time, each read with a real byte cap and reduced to its facts before the next is touched.
            $parts = ['_rels/.rels' => $parts['_rels/.rels'], '[content_types].xml' => $parts['[content_types].xml']] + $parts;
            $budget = self::XML_TOTAL_BYTES;
            $main = '';
            $found = false;

            foreach ($parts as $key => $index) {
                foreach (self::facts(self::part($zip, $index, $budget)) as [$element, $attributes]) {
                    if ('Relationship' === $element) {
                        $kind = self::relationship($attributes);

                        if ('_rels/.rels' === $key && 'officedocument' === $kind && '' === self::mode($attributes)) {
                            $main = strtolower(ltrim($attributes['Target'] ?? '', '/'));
                        }
                    } elseif ('[content_types].xml' === $key) {
                        $found = self::contentType($element, $attributes, $extension, $main) || $found;
                    }
                }

                if ('_rels/.rels' === $key && '' === $main) {
                    throw self::reject('package');
                }
            }

            if (!$found) {
                throw self::reject('main-type');
            }
        } finally {
            $zip->close();
        }
    }

    /**
     * One package part with a REAL byte cap: the stream is read in chunks and refused as soon as the part or the budget of all
     * parts is exceeded, whatever the ZIP directory declares. Nothing larger than the cap is ever held.
     *
     * @param-out int $budget
     */
    private static function part(\ZipArchive $zip, int $index, int &$budget): string
    {
        $stream = $zip->getStreamIndex($index);

        if (!\is_resource($stream)) {
            throw self::reject('zip');
        }
        $xml = '';

        try {
            while (!feof($stream)) {
                $chunk = fread($stream, 65536);

                if (false === $chunk) {
                    throw self::reject('zip');
                }
                $xml .= $chunk;
                $budget -= \strlen($chunk);

                if (\strlen($xml) > self::XML_BYTES || $budget < 0) {
                    throw self::reject('xml-size');
                }
            }
        } finally {
            fclose($stream);
        }

        return $xml;
    }

    /**
     * The `Relationship`, `Default` and `Override` elements of a package part with their attributes: UTF-8 only, no DOCTYPE or
     * entity, no network, streamed by XMLReader so that nothing but these small facts is kept.
     *
     * @return list<array{string, array<string, string>}>
     */
    private static function facts(string $xml): array
    {
        $start = substr($xml, 0, 4);

        // UTF-16/32 (with or without a byte-order mark) and any NUL byte: only UTF-8 is read, so no encoding can hide markup.
        if (str_contains($xml, "\0") || str_starts_with($start, "\xFE\xFF") || str_starts_with($start, "\xFF\xFE")) {
            throw self::reject('encoding');
        }

        if (1 === preg_match('/^(?:\xEF\xBB\xBF)?\s*<\?xml[^>]*encoding\s*=\s*["\']\s*(?!utf-8\s*["\'])/i', $xml) || 1 === preg_match('/<!(DOCTYPE|ENTITY)/i', $xml)) {
            throw self::reject('doctype-or-encoding');
        }
        $previous = libxml_use_internal_errors(true);
        $facts = [];
        $elements = 0;

        try {
            $reader = \XMLReader::XML($xml, null, \LIBXML_NONET|\LIBXML_NOWARNING|\LIBXML_NOERROR);

            if (!$reader instanceof \XMLReader) {
                throw self::reject('xml');
            }

            while ($reader->read()) {
                if (\XMLReader::DOC_TYPE === $reader->nodeType || \XMLReader::ENTITY_REF === $reader->nodeType) {
                    throw self::reject('doctype-or-encoding');
                }

                if (\XMLReader::ELEMENT !== $reader->nodeType) {
                    continue;
                }
                ++$elements;

                $local = $reader->localName;

                if (!\in_array($local, ['Relationship', 'Default', 'Override'], true)) {
                    continue;
                }
                $attributes = [];

                if ($reader->moveToFirstAttribute()) {
                    do {
                        $attributes[$reader->name] = $reader->value;
                    } while ($reader->moveToNextAttribute());
                }
                $facts[] = [$local, $attributes];
                $reader->moveToElement();
            }

            foreach (libxml_get_errors() as $error) {
                if ($error->level >= \LIBXML_ERR_ERROR) {
                    throw self::reject('xml');
                }
            }

            if (0 === $elements) {
                throw self::reject('xml');
            }
            $reader->close();
        } finally {
            libxml_clear_errors();
            libxml_use_internal_errors($previous);
        }

        return $facts;
    }

    /**
     * @param array<string, string> $attributes
     *
     * @return string the lowercase relationship kind
     */
    private static function relationship(array $attributes): string
    {
        $kind = self::tail($attributes['Type'] ?? '');
        $remote = '' !== self::mode($attributes) || 1 === preg_match('~^\s*[a-z][a-z0-9+.-]*:~i', $attributes['Target'] ?? '');

        // External targets are hyperlinks only; code, templates, objects, packages and chunks are refused wherever they sit.
        if ('' === $kind || 1 === preg_match(self::REFUSED_RELATION, $kind) || ($remote && 'hyperlink' !== $kind)) {
            throw self::reject('relationship');
        }

        return $kind;
    }

    /**
     * @param array<string, string> $attributes
     *
     * @return bool whether this element is the Override of the main part with the main type of the extension
     */
    private static function contentType(string $element, array $attributes, string $extension, string $main): bool
    {
        $type = strtolower(trim($attributes['ContentType'] ?? ''));

        if (1 === preg_match(self::REFUSED_TYPE, $type)) {
            throw self::reject('content-type');
        }

        if (str_ends_with($type, '.main+xml') && $type !== self::MAIN_PART[$extension]) {
            throw self::reject('main-type');
        }

        return 'Override' === $element && $type === self::MAIN_PART[$extension] && strtolower(ltrim($attributes['PartName'] ?? '', '/')) === $main;
    }

    /**
     * The lowercase `TargetMode` (`external`) or the empty string for an internal target; anything unknown counts as external.
     *
     * @param array<string, string> $attributes
     */
    private static function mode(array $attributes): string
    {
        $mode = strtolower(trim($attributes['TargetMode'] ?? ''));

        return '' === $mode || 'internal' === $mode ? '' : 'external';
    }

    private static function tail(string $type): string
    {
        $position = strrpos($type, '/');

        return strtolower(trim(false === $position ? $type : substr($type, $position + 1)));
    }

    private static function reject(string $why): DocumentRejected
    {
        return new DocumentRejected('Unsupported document content (' . $why . ').');
    }

    /** A relative path inside the package: no traversal, no absolute or drive path, no backslash, no control character. */
    private static function safeName(string $name): bool
    {
        if ('' === $name || \strlen($name) > self::ZIP_NAME_BYTES || 1 === preg_match('~[\x00-\x1f\x7f\\\\:]~', $name) || str_starts_with($name, '/')) {
            return false;
        }

        return array_all(explode('/', $name), fn ($segment): bool => '..' !== $segment && '.' !== $segment);
    }

    /** AutoCAD R13 and later: `AC10` and two digits (AC1014 ... AC1032 and on). */
    private static function dwg(string $path, int $bytes): void
    {
        $head = self::read($path, 0, 6);

        if ($bytes < self::DWG_MIN || 1 !== preg_match('/^AC10(1[4-9]|[2-9]\d)$/D', $head)) {
            throw new DocumentRejected('Unsupported document content.');
        }
    }

    /** ASCII DXF: the section header at the start and the end marker at the end, no NUL byte in the first block. */
    private static function dxf(string $path, int $bytes): void
    {
        $head = self::read($path, 0, self::HEAD);
        $tail = self::read($path, max(0, $bytes - 64), 64);

        if (str_contains($head, "\0") || 1 !== preg_match('/^ {0,2}0\r?\nSECTION\r?\n {0,2}2\r?\n[A-Z]+\r?\n/D', $head) || 1 !== preg_match('/ {0,2}0\r?\nEOF\s*$/D', $tail)) {
            throw new DocumentRejected('Unsupported document content.');
        }
    }

    /** @param int<1, max> $length */
    private static function read(string $path, int $offset, int $length): string
    {
        $handle = @fopen($path, 'rb');

        if (false === $handle) {
            throw new DocumentRejected('The document is unreadable.');
        }

        try {
            fseek($handle, $offset);
            $data = fread($handle, $length);
        } finally {
            fclose($handle);
        }

        return \is_string($data) ? $data : '';
    }
}
