<?php

declare(strict_types=1);

namespace App\Tests\Unit\Media;

use App\Core\Media\Application\DocumentCheck;
use App\Core\Media\Application\DocumentRejected;
use App\Core\Media\Application\DocumentTooLarge;
use App\Tests\Support\ArchiveDocuments;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Symfony\Component\Filesystem\Filesystem;

/** The reusable content check of ordinary documents (R-95-40): the detected content decides, never name or declared type. */
#[Group('critical')]
final class DocumentCheckTest extends TestCase
{
    private string $directory = '';

    protected function setUp(): void
    {
        $this->directory = sys_get_temp_dir() . '/document-check-' . bin2hex(random_bytes(6));
        new Filesystem()->mkdir($this->directory);
    }

    protected function tearDown(): void
    {
        new Filesystem()->remove($this->directory);
    }

    public static function pdf(string $inside = ''): string
    {
        return "%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n" . $inside . "trailer\n<< /Root 1 0 R >>\nstartxref\n0\n%%EOF\n";
    }

    public function testAPdfPassesAndOnlyTheExtensionOfItsOwnTypeConfirmsIt(): void
    {
        $path = $this->file(self::pdf());
        self::assertSame('application/pdf', DocumentCheck::inspect($path));
        self::assertSame('application/pdf', DocumentCheck::inspect($path, 'PDF'));
        self::assertTrue(DocumentCheck::claims('pdf'));
        self::assertFalse(DocumentCheck::claims('png'));

        foreach (['png', 'html', 'docx', ''] as $extension) {
            try {
                DocumentCheck::inspect($path, $extension);
                self::fail('The extension ' . $extension . ' confirmed a PDF.');
            } catch (DocumentRejected) {
                $this->addToAssertionCount(1);
            }
        }
    }

    /** @return iterable<string, array{string, string, string}> */
    public static function archives(): iterable
    {
        yield 'tar.gz' => [ArchiveDocuments::tarGzip(), 'gz', 'application/gzip'];

        yield 'tgz' => [ArchiveDocuments::tarGzip(), 'TGZ', 'application/gzip'];

        yield 'zip with a long comment containing a signature' => [ArchiveDocuments::zip(str_repeat('a', 65531) . "PK\x05\x06"), 'ZIP', 'application/zip'];
    }

    #[DataProvider('archives')]
    public function testArchivesAreDetectedByContentAndEnforceTheDocumentLimit(string $content, string $extension, string $mime): void
    {
        $path = $this->file($content);
        self::assertTrue(DocumentCheck::claims($extension));
        self::assertSame($mime, DocumentCheck::inspect($path, $extension));
        self::assertSame($mime, DocumentCheck::inspect($path));
        $handle = fopen($path, 'r+');
        self::assertIsResource($handle);
        ftruncate($handle, DocumentCheck::BYTES + 1);
        fclose($handle);
        clearstatcache(true, $path);
        $this->expectException(DocumentTooLarge::class);
        DocumentCheck::inspect($path, $extension);
    }

    /** @return iterable<string, array{string, string}> */
    public static function spoofedArchives(): iterable
    {
        foreach (['gz', 'tgz', 'zip'] as $extension) {
            yield 'html renamed ' . $extension => ['<!doctype html><script>ARCHIVE_CANARY</script>', $extension];

            yield 'script renamed ' . $extension => ['<?php echo "ARCHIVE_CANARY";', $extension];

            yield 'pdf renamed ' . $extension => [self::pdf(), $extension];
        }

        yield 'markup before zip' => ['<html><script>ARCHIVE_CANARY</script></html>' . ArchiveDocuments::zip(), 'zip'];

        yield 'markup before gzip' => ['<html></html>' . ArchiveDocuments::tarGzip(), 'gz'];

        yield 'zip renamed gzip' => [ArchiveDocuments::zip(), 'gz'];

        yield 'gzip renamed zip' => [ArchiveDocuments::tarGzip(), 'zip'];

        yield 'zip header only' => ["PK\x03\x04" . str_repeat("\0", 64), 'zip'];

        yield 'truncated zip' => [substr(ArchiveDocuments::zip(), 0, -1), 'zip'];

        yield 'script appended to zip' => [ArchiveDocuments::zip() . '<?php echo "ARCHIVE_CANARY";', 'zip'];

        yield 'gzip header only' => ["\x1f\x8b\x08\0" . str_repeat("\0", 20), 'tgz'];

        yield 'gzipped html is not a tar' => [(string) gzencode('<html><script>ARCHIVE_CANARY</script></html>'), 'gz'];

        yield 'tar magic inside a gzipped script' => [(string) gzencode(str_pad('<?php echo "ARCHIVE_CANARY";', 257, ' ') . "ustar\0" . str_repeat(' ', 249)), 'tgz'];

        $tar = (string) gzdecode(ArchiveDocuments::tarGzip());
        $tar[0] = 'x';

        yield 'tar with a corrupted header checksum' => [(string) gzencode($tar), 'tgz'];
    }

    #[DataProvider('spoofedArchives')]
    public function testRenamedPolyglotOrMalformedArchivesAreRejected(string $content, string $extension): void
    {
        $this->expectException(DocumentRejected::class);
        DocumentCheck::inspect($this->file($content), $extension);
    }

    /** @return iterable<string, array{string}> */
    public static function spoofedContent(): iterable
    {
        yield 'html renamed pdf' => ['<!doctype html><script>alert("DOCUMENT_CANARY")</script>'];

        yield 'php' => ['<?php echo "DOCUMENT_CANARY";'];

        yield 'png' => [(string) file_get_contents(dirname(__DIR__, 2) . '/Fixtures/media/polyglot.png')];

        yield 'leading junk before the pdf header' => ["<html></html>\n" . self::pdf()];

        yield 'truncated pdf without trailer' => ["%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n"];

        yield 'pdf header only' => ['%PDF-'];

        yield 'unknown version' => [str_replace('%PDF-1.4', '%PDF-9.9', self::pdf())];

        yield 'zip' => ["PK\x03\x04" . str_repeat("\0", 64)];
    }

    #[DataProvider('spoofedContent')]
    public function testContentThatIsNotAPdfIsRefusedWhateverItIsCalled(string $content): void
    {
        $this->expectException(DocumentRejected::class);
        DocumentCheck::inspect($this->file($content), 'pdf');
    }

    public function testEmptyOversizedLinkedAndMissingFilesAreRefusedBeforeAnythingIsRead(): void
    {
        $empty = $this->file('');

        try {
            DocumentCheck::inspect($empty, 'pdf');
            self::fail('An empty file passed.');
        } catch (DocumentRejected $error) {
            self::assertNotInstanceOf(DocumentTooLarge::class, $error);
        }
        $large = $this->file(self::pdf());
        $handle = fopen($large, 'r+');
        self::assertIsResource($handle);
        ftruncate($handle, DocumentCheck::BYTES + 1);
        fclose($handle);

        try {
            DocumentCheck::inspect($large, 'pdf');
            self::fail('An oversized file passed.');
        } catch (DocumentTooLarge) {
            $this->addToAssertionCount(1);
        }
        $link = $this->directory . '/link';
        symlink($this->file(self::pdf()), $link);

        foreach ([$link, $this->directory, $this->directory . '/missing', 'https://example.invalid/a.pdf'] as $path) {
            try {
                DocumentCheck::inspect($path, 'pdf');
                self::fail('A non-regular local file passed.');
            } catch (DocumentRejected) {
                $this->addToAssertionCount(1);
            }
        }
    }

    private function file(string $content): string
    {
        $path = $this->directory . '/' . bin2hex(random_bytes(4));
        file_put_contents($path, $content);

        return $path;
    }
}
