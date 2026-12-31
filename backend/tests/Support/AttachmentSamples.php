<?php

declare(strict_types=1);

namespace App\Tests\Support;

/** Small generated documents for the attachment content checks (#1160): one valid file per type and the parts to spoil it with. */
final class AttachmentSamples
{
    private const string SHEET = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml';
    private const string WORD = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml';

    /** @param array<string, string> $entries extra or replacing ZIP entries (name => bytes) */
    public static function xlsx(array $entries = [], string $main = self::SHEET): string
    {
        return self::package('/xl/workbook.xml', $main, 'xl/workbook.xml', $entries);
    }

    /** @param array<string, string> $entries */
    public static function docx(array $entries = [], string $main = self::WORD): string
    {
        return self::package('/word/document.xml', $main, 'word/document.xml', $entries);
    }

    public static function dwg(string $version = 'AC1032'): string
    {
        return $version . "\0\0\0\0\0\x1d\x00" . str_repeat("\x01\x02\x03\x04", 128);
    }

    public static function dxf(): string
    {
        return "  0\nSECTION\n  2\nHEADER\n  9\n\$ACADVER\n  1\nAC1032\n  0\nENDSEC\n  0\nEOF\n";
    }

    /** A sample of the type by extension. */
    public static function of(string $extension): string
    {
        return match ($extension) {
            'pdf'   => "%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\nstartxref\n0\n%%EOF\n",
            'xlsx'  => self::xlsx(),
            'docx'  => self::docx(),
            'dwg'   => self::dwg(),
            default => self::dxf(),
        };
    }

    /** @param array<string, string> $entries a null-free map; the key `[Content_Types].xml` replaces the generated one */
    public static function zip(array $entries): string
    {
        $path = tempnam(sys_get_temp_dir(), 'zip-sample-');
        $zip = new \ZipArchive();
        $zip->open((string) $path, \ZipArchive::CREATE|\ZipArchive::OVERWRITE);

        foreach ($entries as $name => $bytes) {
            $zip->addFromString($name, $bytes);
        }
        $zip->close();
        $data = (string) file_get_contents((string) $path);
        unlink((string) $path);

        return $data;
    }

    /** @param array<string, string> $entries */
    private static function package(string $part, string $main, string $file, array $entries): string
    {
        $types = '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
            . '<Default Extension="xml" ContentType="application/xml"/><Override PartName="' . $part . '" ContentType="' . $main . '"/></Types>';

        return self::zip($entries + [
            '[Content_Types].xml' => $types,
            '_rels/.rels'         => '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="' . $file . '"/></Relationships>',
            $file                 => '<?xml version="1.0"?><root/>',
        ]);
    }
}
