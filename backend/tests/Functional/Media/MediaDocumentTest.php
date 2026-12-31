<?php

declare(strict_types=1);

namespace App\Tests\Functional\Media;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Identity\Domain\Profile;
use App\Core\Media\Application\DocumentCheck;
use App\Core\Media\Application\ReleaseInventory;
use App\Core\Media\Domain\MediaAsset;
use App\Core\Media\Domain\MediaFolder;
use App\Core\Media\Infrastructure\MediaPipeline;
use App\Core\Media\Presentation\Console\StorageCheckCommand;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\ArchiveDocuments;
use App\Tests\Support\StaffAccounts;
use App\Tests\Unit\Media\DocumentCheckTest;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\TestWith;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Tester\CommandTester;
use Symfony\Component\Filesystem\Filesystem;
use Symfony\Component\HttpFoundation\File\UploadedFile;
use Symfony\Component\Uid\Uuid;
use Symfony\Contracts\HttpClient\ResponseInterface;

/**
 * Ordinary documents (#938): the upload refuses spoofed content, a document stays private until it is released, a
 * released one is served only as a download, and no other asset can be served through the document route.
 */
#[Group('critical')]
final class MediaDocumentTest extends ApiTestCase
{
    use StaffAccounts;

    private const array HEADERS = ['Accept' => 'application/json', 'Origin' => 'http://localhost', 'Content-Type' => 'multipart/form-data', 'X-Requested-With' => 'XMLHttpRequest'];

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;
    private string $storage = '';
    private string $scratch = '';

    /** @var list<string> */
    private array $created = [];

    protected function setUp(): void
    {
        $this->storage = self::getContainer()->getParameter('app.media_dir');
        $this->scratch = sys_get_temp_dir() . '/media-document-' . bin2hex(random_bytes(6));
        new Filesystem()->mkdir([$this->scratch, $this->storage . '/private']);
    }

    protected function tearDown(): void
    {
        $files = new Filesystem();

        foreach ($this->created as $id) {
            $files->remove([$this->storage . '/private/' . $id, $this->storage . '/public/' . $id]);
        }
        $files->remove($this->scratch);
        parent::tearDown();
    }

    /** @return iterable<string, array{string, string, int}> */
    public static function refusedUploads(): iterable
    {
        yield 'html renamed pdf' => ['<!doctype html><script>alert("DOCUMENT_CANARY")</script>', 'catalogue.pdf', 415];

        yield 'png renamed pdf' => [(string) file_get_contents(dirname(__DIR__, 2) . '/Fixtures/media/polyglot.png'), 'catalogue.pdf', 415];

        yield 'pdf renamed png' => [DocumentCheckTest::pdf(), 'catalogue.png', 415];

        yield 'pdf without extension' => [DocumentCheckTest::pdf(), 'catalogue', 415];

        yield 'html before the pdf header' => ["<html><script>DOCUMENT_CANARY</script></html>\n" . DocumentCheckTest::pdf(), 'catalogue.pdf', 415];

        yield 'truncated pdf' => ["%PDF-1.4\n1 0 obj\n<< >>\nendobj\n", 'catalogue.pdf', 415];

        yield 'executable macro document' => ["PK\x03\x04" . str_repeat("\0", 64), 'catalogue.docx', 415];

        yield 'html renamed tar.gz' => ['<!doctype html><script>ARCHIVE_CANARY</script>', 'download.tar.gz', 415];

        yield 'script renamed zip' => ['<?php echo "ARCHIVE_CANARY";', 'download.zip', 415];

        yield 'markup before zip' => ['<html></html>' . ArchiveDocuments::zip(), 'download.zip', 415];

        yield 'compressed script renamed tgz' => [(string) gzencode('<?php echo "ARCHIVE_CANARY";'), 'download.tgz', 415];
    }

    #[DataProvider('refusedUploads')]
    public function testSpoofedOrMalformedDocumentsCreateNeitherAssetNorFile(string $content, string $name, int $status): void
    {
        $client = $this->editor();
        // The storage directory is shared with the other test workers, so the proof is about these very bytes (made
        // unique here) and the worker's own database, never a listing of the directory.
        $content .= "\n% " . bin2hex(random_bytes(8));
        $assets = $this->assets();
        self::assertSame($status, $this->upload($client, $content, $name)->getStatusCode());
        self::assertSame($assets, $this->assets());
        self::assertSame(0, $this->storedCopies(strlen($content), hash('sha256', $content)));
    }

    public function testAnOversizedDocumentIsRefusedBeforeItIsInspected(): void
    {
        $client = $this->editor();
        $assets = $this->assets();
        $path = $this->scratch . '/large.pdf';
        file_put_contents($path, DocumentCheckTest::pdf());
        $handle = fopen($path, 'r+');
        self::assertIsResource($handle);
        ftruncate($handle, DocumentCheck::BYTES + 1);
        fclose($handle);
        // The application limit applies to an already parsed upload; nginx and PHP refuse earlier at the real edge (app.ini).
        self::assertSame(413, $this->uploadFile($client, $path, 'large.pdf')->getStatusCode());
        self::assertSame($assets, $this->assets());
        self::assertSame(0, $this->storedCopies(DocumentCheck::BYTES + 1, (string) hash_file('sha256', $path)));
    }

    public function testAPdfIsStoredPrivatelyAndServedOnlyAsADownloadAfterAnExplicitRelease(): void
    {
        $canary = '<script>alert("DOCUMENT_CANARY")</script><!doctype html><html>';
        $pdf = DocumentCheckTest::pdf('% ' . $canary . "\n");
        $editor = $this->editor();
        $response = $this->upload($editor, $pdf, "Offer\u{202E}<b>x</b>_2026.pdf");
        self::assertSame(202, $response->getStatusCode(), $response->getContent(false));
        $item = $response->toArray();
        self::assertArrayHasKey('formerFolderName', $item);
        self::assertNull($item['formerFolderName']);
        $this->created[] = $item['id'];
        self::assertSame(['document', 'ready', 'application/pdf', strlen($pdf), 'protected', null], [$item['kind'], $item['status'], $item['mime'], $item['originalBytes'], $item['releaseState'], $item['publicUrl']]);
        self::assertSame([], $item['variants']);
        // The sanitised file name (after the last slash) gives the plain-text title.
        self::assertSame(['en' => 'b> 2026'], $item['title']);
        self::assertStringNotContainsString($this->storage, $response->getContent());
        // The original lives under a generated ID only, never in public storage, never under the name of the client.
        self::assertFileExists($this->storage . '/private/' . $item['id'] . '/original.pdf');
        self::assertSame(['original.pdf', 'record.json'], $this->names($this->storage . '/private/' . $item['id'] . '/*'));
        self::assertFileDoesNotExist($this->storage . '/public/' . $item['id']);
        self::assertSame($pdf, file_get_contents($this->storage . '/private/' . $item['id'] . '/original.pdf'));
        // The first release names the address after the title: lower case words, nothing of the markup or the control character.
        $public = '/media/' . $item['id'] . '/d1-' . hash('sha256', $pdf) . '/b-2026.pdf';
        $unnamed = '/media/' . $item['id'] . '/d1-' . hash('sha256', $pdf) . '/document.pdf';
        $wrong = '/media/' . $item['id'] . '/d1-' . hash('sha256', $pdf) . '/another-name.pdf';

        // Not released: no byte, no validator, no range and no redirect for anyone, also not for staff, under any name.
        foreach ([$this->guest(), $editor] as $client) {
            foreach ([$public, $unnamed, $wrong] as $address) {
                foreach (['GET', 'HEAD'] as $method) {
                    foreach ([[], ['Range' => 'bytes=0-3'], ['If-None-Match' => '*']] as $headers) {
                        $denied = $client->request($method, $address, ['headers' => $headers]);
                        self::assertSame(404, $denied->getStatusCode());
                        self::assertSame('', $denied->getContent(false));
                        self::assertArrayNotHasKey('etag', $denied->getHeaders(false));
                        self::assertArrayNotHasKey('content-range', $denied->getHeaders(false));
                        self::assertArrayNotHasKey('location', $denied->getHeaders(false));
                    }
                }
            }
        }
        // The admin original needs the session and is a download as well.
        self::assertSame(401, $this->guest()->request('GET', $item['originalUrl'])->getStatusCode());
        $original = $editor->request('GET', $item['originalUrl']);
        self::assertSame(200, $original->getStatusCode());
        $this->assertDownload($original);
        self::assertSame($pdf, $editor->getKernelBrowser()->getInternalResponse()->getContent());

        // The library shows the name before the release and sends it; no release makes one up (#2596).
        $shown = $editor->request('GET', '/api/admin/media/' . $item['id'])->toArray()['publicNameSuggestion'];
        self::assertSame('b-2026', $shown);
        $released = $editor->request('POST', '/api/admin/media/' . $item['id'] . '/release', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['version' => $item['version'], 'released' => true, 'publicName' => $shown]]);
        self::assertSame(200, $released->getStatusCode(), $released->getContent(false));
        self::assertSame(['public', $public], [$released->toArray()['releaseState'], $released->toArray()['publicUrl']]);

        $guest = $this->guest();
        $get = $guest->request('GET', $public);
        self::assertSame(200, $get->getStatusCode());
        $this->assertDownload($get);
        self::assertStringContainsString('must-revalidate', $get->getHeaders()['cache-control'][0]);
        self::assertSame($pdf, $guest->getKernelBrowser()->getInternalResponse()->getContent());
        // A visitor saves the document under its public name. Nobody edited the title here, so the name repeats the words of
        // the uploaded file name: the library may propose them to the person who releases, and nothing else names a file
        // (MediaPublicNameTest, MediaMigrationTest).
        self::assertSame('attachment; filename=b-2026.pdf', $get->getHeaders()['content-disposition'][0]);
        $etag = $get->getHeaders()['etag'][0];

        // The address of the releases before #2596 and a wrong name move to the current one, whatever the request carries.
        foreach ([$unnamed, $wrong] as $address) {
            foreach (['GET', 'HEAD'] as $method) {
                foreach ([[], ['Range' => 'bytes=0-3'], ['If-None-Match' => $etag], ['Range' => 'bytes=0-3', 'If-Range' => $etag]] as $headers) {
                    $moved = $guest->request($method, $address, ['headers' => $headers]);
                    self::assertSame(301, $moved->getStatusCode());
                    self::assertSame([$public], $moved->getHeaders(false)['location']);
                    self::assertSame('must-revalidate, no-cache, public', $moved->getHeaders(false)['cache-control'][0]);
                    self::assertSame('', $moved->getContent(false));
                    self::assertArrayNotHasKey('etag', $moved->getHeaders(false));
                    self::assertArrayNotHasKey('content-disposition', $moved->getHeaders(false));
                }
            }
        }
        // The staff download keeps the conservative stem of the uploaded name; unsafe characters fall back to the generated one.
        self::assertSame('attachment; filename=document-' . $item['id'] . '.pdf', $editor->request('GET', $item['originalUrl'])->getHeaders()['content-disposition'][0]);

        // A document that was public before names existed has none: `document.pdf` is then the address that answers, the
        // download keeps the name it had (here the generated one, because the file name is not plain), and a name moves there.
        $db = self::getContainer()->get(\Doctrine\DBAL\Connection::class);
        $db->update('media_asset', ['public_name' => null], ['id' => $item['id']]);
        $plain = $guest->request('GET', $unnamed);
        self::assertSame(200, $plain->getStatusCode());
        self::assertSame('attachment; filename=document-' . $item['id'] . '.pdf', $plain->getHeaders()['content-disposition'][0]);
        self::assertSame($unnamed, $editor->request('GET', '/api/admin/media/' . $item['id'])->toArray()['publicUrl']);

        foreach ([$public, $wrong] as $named) {
            self::assertSame([$unnamed], $guest->request('GET', $named)->getHeaders(false)['location']);
        }
        $db->update('media_asset', ['public_name' => 'b-2026'], ['id' => $item['id']]);
        self::assertSame(200, $guest->request('GET', $public)->getStatusCode());

        $head = $guest->request('HEAD', $public);
        self::assertSame(200, $head->getStatusCode());
        self::assertSame((string) strlen($pdf), $head->getHeaders()['content-length'][0]);
        self::assertSame('', $guest->getKernelBrowser()->getInternalResponse()->getContent());
        $this->assertDownload($head);

        $partial = $guest->request('GET', $public, ['headers' => ['Range' => 'bytes=2-9', 'If-Range' => $etag]]);
        self::assertSame(206, $partial->getStatusCode());
        self::assertSame(substr($pdf, 2, 8), $guest->getKernelBrowser()->getInternalResponse()->getContent());
        self::assertSame('bytes 2-9/' . strlen($pdf), $partial->getHeaders()['content-range'][0]);
        $this->assertDownload($partial);
        $notModified = $guest->request('GET', $public, ['headers' => ['If-None-Match' => $etag]]);
        self::assertSame(304, $notModified->getStatusCode());
        $this->assertDownloadHeaders($notModified);
        $unsatisfiable = $guest->request('GET', $public, ['headers' => ['Range' => 'bytes=999999-']]);
        self::assertSame(416, $unsatisfiable->getStatusCode());
        self::assertSame('0', $unsatisfiable->getHeaders(false)['content-length'][0]);
        $this->assertDownloadHeaders($unsatisfiable);

        // Only the exact released bytes: another profile, extension or path is not this document.
        foreach ([str_replace('d1-', 'd2-', $public), str_replace('.pdf', '.html', $public), str_replace('/d1-' . hash('sha256', $pdf), '/d1-' . hash('sha256', 'other'), $public), $public . '/x'] as $url) {
            self::assertSame(404, $guest->request('GET', $url)->getStatusCode());
        }

        // A document has no previews to regenerate.
        $regenerate = $editor->request('POST', '/api/admin/media/' . $item['id'] . '/regenerate', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['version' => $released->toArray()['version']]]);
        self::assertSame(422, $regenerate->getStatusCode());

        $base = '/api/admin/media/' . $item['id'];
        $trash = $editor->request('POST', $base . '/trash', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['version' => $released->toArray()['version']]])->toArray();
        self::assertTrue($trash['trashed']);
        self::assertFileExists($this->storage . '/private/' . $item['id'] . '/original.pdf');
        self::assertFileDoesNotExist($this->storage . '/private/tombstones/' . $item['id'] . '.json');

        foreach ([$public, $unnamed, $wrong] as $address) {
            foreach (['GET', 'HEAD'] as $method) {
                $denied = $guest->request($method, $address, ['headers' => ['If-None-Match' => $etag, 'Range' => 'bytes=0-3']]);
                self::assertSame(404, $denied->getStatusCode());
                self::assertSame('', $denied->getContent(false));
                self::assertArrayNotHasKey('etag', $denied->getHeaders(false));
                self::assertArrayNotHasKey('location', $denied->getHeaders(false));
            }
        }
        self::assertSame(404, $editor->request('GET', $item['originalUrl'])->getStatusCode());
        $restored = $editor->request('POST', $base . '/restore', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['version' => $trash['version']]])->toArray();
        self::assertSame('protected', $restored['releaseState']);
        self::assertSame($item['title'], $restored['title']);
        self::assertSame(404, $guest->request('GET', $public)->getStatusCode());
        $released = $editor->request('POST', $base . '/release', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['version' => $restored['version'], 'released' => true]]);
        self::assertSame(200, $released->getStatusCode());
        self::assertSame(200, $guest->request('GET', $public)->getStatusCode());

        // Revoking denies GET, HEAD and ranges at once, with the validator that was valid a moment ago.
        $revoked = $editor->request('POST', '/api/admin/media/' . $item['id'] . '/release', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['version' => $released->toArray()['version'], 'released' => false]]);
        self::assertSame(200, $revoked->getStatusCode());

        foreach ([$public, $unnamed, $wrong] as $address) {
            foreach (['GET', 'HEAD'] as $method) {
                foreach ([[], ['Range' => 'bytes=0-3'], ['If-None-Match' => $etag], ['Range' => 'bytes=0-3', 'If-Range' => $etag]] as $headers) {
                    $denied = $guest->request($method, $address, ['headers' => $headers]);
                    self::assertSame(404, $denied->getStatusCode());
                    self::assertSame('', $denied->getContent(false));
                    self::assertArrayNotHasKey('etag', $denied->getHeaders(false));
                    self::assertArrayNotHasKey('location', $denied->getHeaders(false));
                }
            }
        }
    }

    /** @return iterable<string, array{string, string, string, string}> */
    public static function archiveUploads(): iterable
    {
        yield 'tar.gz' => [ArchiveDocuments::tarGzip(), 'Download.tar.gz', 'tgz', 'application/gzip'];

        yield 'tgz' => [ArchiveDocuments::tarGzip(), 'Download.tgz', 'tgz', 'application/gzip'];

        yield 'zip' => [ArchiveDocuments::zip(), 'Download.zip', 'zip', 'application/zip'];
    }

    #[DataProvider('archiveUploads')]
    public function testArchivesUseTheDocumentUploadReleaseAndDownloadPath(string $content, string $name, string $extension, string $mime): void
    {
        $editor = $this->editor();
        // uploadFile deliberately declares PDF: the actual archive content determines the type.
        $response = $this->upload($editor, $content, $name);
        self::assertSame(202, $response->getStatusCode(), $response->getContent(false));
        $item = $response->toArray();
        $this->created[] = $item['id'];
        self::assertSame(['document', 'ready', $mime, strlen($content), [], null], [$item['kind'], $item['status'], $item['mime'], $item['originalBytes'], $item['variants'], $item['publicUrl']]);
        $original = $this->storage . '/private/' . $item['id'] . '/original.' . $extension;
        self::assertSame($content, file_get_contents($original));
        self::assertFileDoesNotExist($this->storage . '/public/' . $item['id']);
        $guest = $this->guest();
        self::assertSame(401, $guest->request('GET', $item['originalUrl'])->getStatusCode());
        $url = '/media/' . $item['id'] . '/d1-' . hash('sha256', $content) . '/download.' . $extension;
        $unnamed = '/media/' . $item['id'] . '/d1-' . hash('sha256', $content) . '/document.' . $extension;
        self::assertSame(404, $guest->request('GET', $url)->getStatusCode());
        self::assertSame(404, $guest->request('GET', $unnamed)->getStatusCode());
        $released = $this->releaseDocument($editor, $item);
        self::assertSame($url, $released['publicUrl']);
        self::assertSame([$url], $guest->request('GET', $unnamed)->getHeaders(false)['location']);

        // Another type is not this document, under the current name and under the old one.
        foreach (['/download.', '/document.'] as $name) {
            self::assertSame(404, $guest->request('GET', '/media/' . $item['id'] . '/d1-' . hash('sha256', $content) . $name . ('zip' === $extension ? 'pdf' : 'zip'))->getStatusCode());
        }
        // A compressed archive is saved as `.tar.gz`: the staff copy under the uploaded name, the public one under the public name.
        $ending = 'tgz' === $extension ? 'tar.gz' : $extension;

        foreach ([[$editor, $item['originalUrl'], 'Download.' . $ending], [$guest, $url, 'download.' . $ending]] as [$client, $path, $downloadName]) {
            foreach (['GET', 'HEAD'] as $method) {
                $download = $client->request($method, $path);
                self::assertSame(200, $download->getStatusCode());
                $this->assertDownloadHeaders($download);
                self::assertSame($mime, $download->getHeaders()['content-type'][0]);
                self::assertSame('attachment; filename=' . $downloadName, $download->getHeaders()['content-disposition'][0]);
                self::assertSame((string) strlen($content), $download->getHeaders()['content-length'][0]);
                self::assertSame('GET' === $method ? $content : '', $client->getKernelBrowser()->getInternalResponse()->getContent());
            }
        }
        $list = $editor->request('GET', '/api/admin/media?scope=all')->toArray()['items'];
        self::assertContains($item['id'], array_column($list, 'id'));
        self::assertSame(200, $editor->request('POST', '/api/admin/media/' . $item['id'] . '/trash', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['version' => $released['version']]])->getStatusCode());
        self::assertSame(404, $guest->request('GET', $url)->getStatusCode());
        self::assertSame(404, $guest->request('GET', $unnamed)->getStatusCode());
    }

    public function testNoOtherAssetIsServedThroughTheDocumentRouteAndADocumentIsNeverAnImage(): void
    {
        self::getContainer()->get(SettingsSeeder::class)->seed();
        $pipeline = self::getContainer()->get(MediaPipeline::class);
        $input = dirname(__DIR__, 2) . '/Fixtures/media/polyglot.png';
        $id = $pipeline->import($input, 'png');
        $this->created[] = $id;
        $pipeline(new \App\Core\Media\Application\ProcessMedia($id));
        $editor = $this->editor();
        $version = $editor->request('GET', '/api/admin/media/' . $id)->toArray()['version'];
        // An image is released only once it has an alt text (#2598).
        $version = $editor->request('PATCH', '/api/admin/media/' . $id, ['headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'application/merge-patch+json'], 'json' => ['version' => $version, 'alt' => ['en' => 'A test picture']]])->toArray()['version'];
        self::assertSame(200, $editor->request('POST', '/api/admin/media/' . $id . '/release', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['version' => $version, 'released' => true]])->getStatusCode());
        $hash = hash_file('sha256', $input);
        $guest = $this->guest();

        // The released image is public as WebP renditions; its original, with metadata, is not reachable as a document.
        foreach (['d1-' . $hash, 'v2-' . $hash, 'd1-' . str_repeat('0', 64)] as $profile) {
            foreach (['GET', 'HEAD'] as $method) {
                $response = $guest->request($method, '/media/' . $id . '/' . $profile . '/document.pdf', ['headers' => ['Range' => 'bytes=0-3']]);
                self::assertSame(404, $response->getStatusCode());
                self::assertSame('', $response->getContent(false));
            }
        }
        self::assertSame(404, $guest->request('GET', '/media/' . $id . '/d1-' . $hash . '/document.png')->getStatusCode());

        // A released document is no image: it appears in no image projection.
        $upload = $this->upload($editor, DocumentCheckTest::pdf(), 'catalogue.pdf')->toArray();
        $this->created[] = $upload['id'];
        $this->releaseDocument($editor, $upload);
        $references = self::getContainer()->get(\App\Core\Media\Application\MediaReferences::class);
        self::assertNull($references->publicImage($upload['id'], 'en'));
    }

    /** The picker for documents and the pickers for pictures list one kind (#2743): the server filters, so count, pages and search agree. */
    public function testTheListOfOneKindCountsPagesAndSearchesOnlyThatKind(): void
    {
        self::getContainer()->get(SettingsSeeder::class)->seed();
        $editor = $this->editor();
        $created = $editor->request('POST', '/api/admin/media-folders', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['name' => 'Prices']]);
        self::assertSame(201, $created->getStatusCode());
        $manager = self::getContainer()->get(EntityManagerInterface::class);
        $folder = $manager->find(MediaFolder::class, $created->toArray()['id']);
        self::assertInstanceOf(MediaFolder::class, $folder);
        $ids = ['image' => [], 'document' => []];

        // Taking turns, so that a page of 20 without the filter always holds both kinds.
        for ($number = 1; $number <= 23; ++$number) {
            foreach ($number <= 21 ? ['image', 'document'] : ['image'] as $kind) {
                $asset = new MediaAsset(Uuid::v7()->toRfc4122(), hash('sha256', $kind . $number), $kind);
                $asset->uploadedAt = new \DateTimeImmutable('2026-01-01 00:00:00')->modify('+' . $number . ' minutes');
                $asset->title = ['en' => ($number <= 3 ? 'Harbour ' : 'Lake ') . $number];
                $asset->filename = $kind . '-' . $number . ('image' === $kind ? '.png' : '.pdf');
                $asset->folder = $number <= 2 ? $folder : null;
                $manager->persist($asset);
                $ids[$kind][$number] = $asset->id;
            }
        }
        $manager->flush();
        $list = static function (string $query) use ($editor): array {
            $page = $editor->request('GET', '/api/admin/media?' . $query)->toArray();

            return [$page['total'], $page['pages'], $page['page'], array_column($page['items'], 'id')];
        };

        foreach (['image' => 23, 'document' => 21] as $kind => $total) {
            $newest = array_reverse(array_values($ids[$kind]));
            self::assertSame([$total, 2, 1, array_slice($newest, 0, 20)], $list('scope=all&kind=' . $kind), $kind);
            self::assertSame([$total, 2, 2, array_slice($newest, 20)], $list('scope=all&page=2&kind=' . $kind), $kind);
            self::assertSame([3, 1, 1, [$ids[$kind][3], $ids[$kind][2], $ids[$kind][1]]], $list('scope=all&q=harbour&kind=' . $kind), $kind);

            foreach (['folder', 'subtree'] as $scope) {
                self::assertSame([2, 1, 1, [$ids[$kind][2], $ids[$kind][1]]], $list('released=false&scope=' . $scope . '&folder=' . $folder->id . '&kind=' . $kind), $kind . ' ' . $scope);
            }
            self::assertSame([0, 1, 1, []], $list('scope=all&released=true&kind=' . $kind), $kind);
            self::assertSame([0, 1, 1, []], $list('trashed=true&kind=' . $kind), $kind);
        }
        self::assertSame(44, $list('scope=all')[0], 'the library itself shows both kinds');
        self::assertSame(44, $list('scope=all&kind=')[0]);

        foreach (['video', 'Image', 'image,document', 'image%00'] as $unknown) {
            self::assertSame(400, $editor->request('GET', '/api/admin/media?scope=all&kind=' . $unknown)->getStatusCode(), $unknown);
        }
        self::assertSame(401, $this->guest()->request('GET', '/api/admin/media?kind=document')->getStatusCode());
    }

    public function testAPublicLinkByKeyNamesOnlyDeclaredReleasedDocuments(): void
    {
        $editor = $this->editor();
        $pdf = DocumentCheckTest::pdf();
        $item = $this->upload($editor, $pdf, 'Catalogue 2026.pdf')->toArray();
        $this->created[] = $item['id'];
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $asset = $em->find(MediaAsset::class, $item['id']);
        self::assertInstanceOf(MediaAsset::class, $asset);
        $asset->key = 'catalogue';
        $asset->title = ['en' => 'Catalogue 2026', 'de' => 'Katalog 2026'];
        $em->flush();
        $guest = $this->guest();
        // declared but unreleased: the same empty answer as an image (#1233), no failed request in the browser, nothing of the document leaks
        $unreleased = $guest->request('GET', '/api/media/files/by-key/catalogue');
        self::assertSame(200, $unreleased->getStatusCode());
        self::assertSame(['', '', '', 0], [$unreleased->toArray()['url'], $unreleased->toArray()['title'], $unreleased->toArray()['mime'], $unreleased->toArray()['bytes']]);
        self::assertStringNotContainsString('Catalogue 2026', $unreleased->getContent());

        // A client that sends no name, like every document from before names existed (#2596): the link is the plain
        // address, and the download keeps the stored file name with its space, quoted.
        $unnamed = $this->releaseDocument($editor, $em->find(MediaAsset::class, $item['id'])?->toItem() ?? [], false);
        self::assertNull($unnamed['publicName']);
        $plain = $guest->request('GET', '/api/media/files/by-key/catalogue')->toArray()['url'];
        self::assertSame($unnamed['publicUrl'], $plain);
        self::assertStringEndsWith('/document.pdf', $plain);
        self::assertSame('attachment; filename="Catalogue 2026.pdf"', $guest->request('GET', $plain)->getHeaders()['content-disposition'][0]);
        $withdrawn = $editor->request('POST', '/api/admin/media/' . $item['id'] . '/release', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['version' => $unnamed['version'], 'released' => false]])->toArray();

        // The release of the library sends the name it shows.
        $released = $this->releaseDocument($editor, $withdrawn);
        self::assertSame([$released['publicUrl']], $guest->request('GET', $plain)->getHeaders(false)['location']);
        $ref = $guest->request('GET', '/api/media/files/by-key/catalogue?locale=de');
        self::assertSame(200, $ref->getStatusCode());
        $data = $ref->toArray();
        $fields = array_values(array_diff(array_keys($data), ['@context', '@id', '@type']));
        sort($fields);
        self::assertSame(['bytes', 'key', 'mime', 'title', 'url'], $fields);
        self::assertSame(['Katalog 2026', $released['publicUrl'], 'application/pdf', strlen($pdf)], [$data['title'], $data['url'], $data['mime'], $data['bytes']]);
        self::assertSame('Catalogue 2026', $guest->request('GET', '/api/media/files/by-key/catalogue?locale=fr')->toArray()['title']);
        self::assertStringNotContainsString($item['id'] . '/original', $ref->getContent());
        self::assertStringNotContainsString('Catalogue 2026.pdf', $ref->getContent());
        // The link carries the public name: the proposal from the title of the default language, sent with the release.
        self::assertStringEndsWith('/catalogue-2026.pdf', $data['url']);
        // The download is saved under that name, with the extension of the detected type.
        self::assertSame('attachment; filename=catalogue-2026.pdf', $guest->request('GET', $data['url'])->getHeaders()['content-disposition'][0]);
        // An image lookup never serves a document key: it answers the empty reference of a declared key without an image.
        self::assertSame([], $guest->request('GET', '/api/media/by-key/catalogue')->toArray()['variants']);

        $trash = $editor->request('POST', '/api/admin/media/' . $item['id'] . '/trash', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['version' => $released['version']]])->toArray();
        $empty = $guest->request('GET', '/api/media/files/by-key/catalogue')->toArray();
        self::assertSame(['', '', '', 0], [$empty['url'], $empty['title'], $empty['mime'], $empty['bytes']]);
        $restored = $editor->request('POST', '/api/admin/media/' . $item['id'] . '/restore', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['version' => $trash['version']]])->toArray();
        self::assertSame('', $guest->request('GET', '/api/media/files/by-key/catalogue')->toArray()['url']);
        $this->releaseDocument($editor, $restored);
        self::assertSame($data['url'], $guest->request('GET', '/api/media/files/by-key/catalogue')->toArray()['url']);

        // A key that is not declared is never served, whatever the library holds.
        $asset = $em->find(MediaAsset::class, $item['id']);
        self::assertInstanceOf(MediaAsset::class, $asset);
        $asset->key = 'undeclared-key';
        $em->flush();
        self::assertSame(404, $guest->request('GET', '/api/media/files/by-key/undeclared-key')->getStatusCode());
        self::assertSame('', $guest->request('GET', '/api/media/files/by-key/catalogue')->toArray()['url'], 'Declared again but without a document under the key: the empty answer.');
        self::assertSame(404, $guest->request('GET', '/api/media/files/by-key/..%2Fetc')->getStatusCode());
    }

    /** The address a link by id in a text resolves to (#2598): only a released document that is not in the trash has one. */
    /** @return iterable<string, array{string, string, string}> */
    public static function replacements(): iterable
    {
        yield 'PDF' => ['list.pdf', DocumentCheckTest::pdf(), DocumentCheckTest::pdf("% new prices\n")];

        yield 'ZIP' => ['list.zip', ArchiveDocuments::zip(), ArchiveDocuments::zip('prices')];

        // Change only the gzip timestamp.
        yield 'tar archive' => ['list.tar.gz', ArchiveDocuments::tarGzip(), substr_replace(ArchiveDocuments::tarGzip(), "\x01", 4, 1)];
    }

    #[DataProvider('replacements')]
    public function testReplaceKeepsTheReleasedDownloadUntilExplicitApproval(string $name, string $first, string $next): void
    {
        $editor = $this->editor();
        $item = $this->upload($editor, $first, $name)->toArray();
        $this->created[] = $item['id'];
        $live = $this->releaseDocument($editor, $item);
        $guest = $this->guest();
        $old = $live['publicUrl'];
        $new = str_replace(hash('sha256', $first), hash('sha256', $next), $old);
        self::assertNotSame($old, $new);
        $operation = Uuid::v7()->toRfc4122();
        $pending = $this->replace($editor, $live, $next, $name, $operation)->toArray();

        foreach (['id', 'key', 'title', 'folderId', 'publicName', 'publicUrl', 'releaseRevision', 'mime'] as $field) {
            self::assertSame($live[$field], $pending[$field], $field);
        }
        self::assertFalse($pending['releaseCurrent']);
        self::assertSame($live['version'] + 1, $pending['version']);
        self::assertSame($pending['version'], $this->replace($editor, $live, $next, $name, $operation)->toArray()['version']);
        self::assertSame(409, $this->replace($editor, $live, $next, $name)->getStatusCode());
        self::assertSame(404, $guest->request('GET', $new)->getStatusCode());
        self::assertSame(200, $guest->request('GET', $old)->getStatusCode());
        self::assertSame($first, $guest->getKernelBrowser()->getInternalResponse()->getContent());
        self::assertSame(200, $editor->request('GET', $pending['originalUrl'])->getStatusCode());
        self::assertSame($next, $editor->getKernelBrowser()->getInternalResponse()->getContent());
        $approved = $this->releaseDocument($editor, $pending);
        self::assertTrue($approved['releaseCurrent']);
        self::assertSame($new, $approved['publicUrl']);

        foreach ([$old, str_replace('/' . $live['publicName'] . '.', '/former-name.', $old)] as $address) {
            $redirect = $guest->request('GET', $address);
            self::assertSame(301, $redirect->getStatusCode());
            self::assertSame([$new], $redirect->getHeaders(false)['location']);
        }
        self::assertSame(200, $guest->request('GET', $new)->getStatusCode());
        self::assertSame($next, $guest->getKernelBrowser()->getInternalResponse()->getContent());
        $editor->request('POST', '/api/admin/media/' . $item['id'] . '/release', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['version' => $approved['version'], 'released' => false]])->toArray();
        self::assertSame(404, $guest->request('GET', $old)->getStatusCode());
        self::assertSame(404, $guest->request('GET', $new)->getStatusCode());
    }

    public function testAKeyUsesTheReleasedSizeAndMissingReplacementNeverServesTheFirstUpload(): void
    {
        $editor = $this->editor();
        $first = DocumentCheckTest::pdf("% A\n");
        $item = $this->upload($editor, $first, 'Catalogue.pdf')->toArray();
        $this->created[] = $item['id'];
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $asset = $em->find(MediaAsset::class, $item['id']);
        self::assertInstanceOf(MediaAsset::class, $asset);
        $asset->key = 'catalogue';
        $em->flush();
        $guest = $this->guest();
        $live = $this->releaseDocument($editor, $item, false);
        $waiting = $this->replace($editor, $live, DocumentCheckTest::pdf("% longer\n"), 'draft.pdf')->toArray();
        $link = $guest->request('GET', '/api/media/files/by-key/catalogue')->toArray();
        self::assertSame([$live['publicUrl'], strlen($first)], [$link['url'], $link['bytes']]);
        $next = DocumentCheckTest::pdf("% B\n");
        $final = $this->replace($editor, $waiting, $next, 'final.pdf')->toArray();
        $approved = $this->releaseDocument($editor, $final, false);
        self::assertNull($approved['publicName']);
        self::assertSame($approved['publicUrl'], $guest->request('GET', '/api/media/files/by-key/catalogue')->toArray()['url']);
        self::assertSame(strlen($first), strlen($next));
        unlink($this->storage . '/private/' . $item['id'] . '/original-' . hash('sha256', $next) . '.pdf');
        $command = new CommandTester(self::getContainer()->get(StorageCheckCommand::class));
        self::assertSame(Command::FAILURE, $command->execute([]));
        self::assertStringContainsString('original_missing ' . $item['id'], $command->getDisplay());
        self::assertSame(404, $editor->request('GET', $final['originalUrl'])->getStatusCode());
        self::assertSame(404, $guest->request('GET', $approved['publicUrl'])->getStatusCode());
        self::assertSame(404, $guest->request('GET', $live['publicUrl'])->getStatusCode());
    }

    public function testInventoryKeepsBothVersionedDocumentsWhileAReplacementWaits(): void
    {
        $editor = $this->editor();
        $item = $this->upload($editor, DocumentCheckTest::pdf("% A\n"), 'prices.pdf')->toArray();
        $this->created[] = $item['id'];
        $published = DocumentCheckTest::pdf("% B\n");
        $draft = DocumentCheckTest::pdf("% C\n");
        $replacement = $this->replace($editor, $item, $published, 'prices.pdf')->toArray();
        $live = $this->releaseDocument($editor, $replacement);
        $pending = $this->replace($editor, $live, $draft, 'prices.pdf')->toArray();
        $path = static fn (string $bytes): string => 'private/' . $item['id'] . '/original-' . hash('sha256', $bytes) . '.pdf';
        $inventory = self::getContainer()->get(ReleaseInventory::class);
        $report = $inventory->report(new \DateTimeImmutable());
        self::assertNotContains($path($published), $report['orphanEntries']);
        self::assertNotContains($path($draft), $report['orphanEntries']);
        self::assertSame(200, $editor->request('GET', $pending['originalUrl'])->getStatusCode());
        self::assertSame($draft, $editor->getKernelBrowser()->getInternalResponse()->getContent());

        unlink($this->storage . '/' . $path($draft));
        self::assertSame(404, $editor->request('GET', $pending['originalUrl'])->getStatusCode());
        $guest = $this->guest();
        self::assertSame(200, $guest->request('GET', $live['publicUrl'])->getStatusCode());
        self::assertSame($published, $guest->getKernelBrowser()->getInternalResponse()->getContent());
    }

    public function testStorageCheckDetectsDamageToTheReleaseWhileTheDraftIsIntact(): void
    {
        $editor = $this->editor();
        $item = $this->upload($editor, DocumentCheckTest::pdf("% A\n"), 'prices.pdf')->toArray();
        $this->created[] = $item['id'];
        $first = $this->releaseDocument($editor, $item);
        $published = DocumentCheckTest::pdf("% B\n");
        $live = $this->releaseDocument($editor, $this->replace($editor, $first, $published, 'prices.pdf')->toArray());
        $draft = DocumentCheckTest::pdf("% C\n");
        $pending = $this->replace($editor, $live, $draft, 'prices.pdf')->toArray();
        $command = new CommandTester(self::getContainer()->get(StorageCheckCommand::class));
        $path = $this->storage . '/private/' . $item['id'] . '/original-' . hash('sha256', $published) . '.pdf';

        $command->execute(['--verify-hashes' => true]);
        self::assertStringNotContainsString($item['id'], $command->getDisplay());
        file_put_contents($path, $draft);
        self::assertSame(Command::FAILURE, $command->execute(['--verify-hashes' => true]));
        self::assertStringContainsString('original_changed ' . $item['id'], $command->getDisplay());

        unlink($path);
        self::assertSame(Command::FAILURE, $command->execute(['--verify-hashes' => true]));
        self::assertStringContainsString('original_missing ' . $item['id'], $command->getDisplay());
        self::assertSame(Command::FAILURE, $command->execute([]));
        self::assertStringContainsString('original_missing ' . $item['id'], $command->getDisplay());
        self::assertSame(404, $this->guest()->request('GET', $live['publicUrl'])->getStatusCode());
        self::assertSame(200, $editor->request('GET', $pending['originalUrl'])->getStatusCode());
        self::assertSame($draft, $editor->getKernelBrowser()->getInternalResponse()->getContent());
    }

    public function testBrokenAndDifferentFormatsLeaveTheDocumentUntouched(): void
    {
        $editor = $this->editor();
        $item = $this->upload($editor, DocumentCheckTest::pdf(), 'list.pdf')->toArray();
        $this->created[] = $item['id'];
        $live = $this->releaseDocument($editor, $item);
        $url = '/api/admin/media/' . $item['id'];
        $before = $editor->request('GET', $url)->toArray();
        self::assertSame(415, $this->replace($editor, $live, '%PDF-1.4', 'list.pdf')->getStatusCode());
        self::assertSame(422, $this->replace($editor, $live, ArchiveDocuments::zip(), 'list.zip')->getStatusCode());
        self::assertSame($before, $editor->request('GET', $url)->toArray());
        self::assertSame([], glob($this->storage . '/private/' . $item['id'] . '/original-*'));
    }

    public function testOnlyAReleasedDocumentHasAnAddressForALinkByItsId(): void
    {
        $editor = $this->editor();
        $item = $this->upload($editor, DocumentCheckTest::pdf(), 'Price list.pdf')->toArray();
        $this->created[] = $item['id'];
        $references = self::getContainer()->get(\App\Core\Media\Application\MediaReferences::class);
        $asked = [strtoupper($item['id']), $item['id'], Uuid::v7()->toRfc4122(), 'no-id', ''];
        self::assertSame([], $references->publicDocuments($asked), 'Uploaded is not public.');
        self::assertSame([], $references->publicDocuments([]));
        $released = $this->releaseDocument($editor, $item);
        self::assertStringEndsWith('/price-list.pdf', (string) $released['publicUrl']);
        self::assertSame([$item['id'] => $released['publicUrl']], $references->publicDocuments($asked));
        // The address follows a rename, so a text that holds the id needs no change.
        $renamed = $editor->request('PATCH', '/api/admin/media/' . $item['id'], ['headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'application/merge-patch+json'], 'json' => ['version' => $released['version'], 'publicName' => 'price-list-2027']])->toArray();
        self::assertStringEndsWith('/price-list-2027.pdf', (string) $renamed['publicUrl']);
        self::assertSame([$item['id'] => $renamed['publicUrl']], $references->publicDocuments($asked));
        $withdrawn = $editor->request('POST', '/api/admin/media/' . $item['id'] . '/release', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['version' => $renamed['version'], 'released' => false]])->toArray();
        self::assertSame([], $references->publicDocuments($asked), 'Withdrawn is not public.');
        $again = $this->releaseDocument($editor, $withdrawn);
        self::assertSame([$item['id'] => $again['publicUrl']], $references->publicDocuments($asked));
        $editor->request('POST', '/api/admin/media/' . $item['id'] . '/trash', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['version' => $again['version']]]);
        self::assertSame([], $references->publicDocuments($asked), 'In the trash is not public.');
    }

    #[TestWith(['released'])]
    #[TestWith(['unreleased'])]
    #[TestWith(['withdrawn'])]
    public function testRepairCannotSubstituteTheInitialUploadForAMissingDraft(string $state): void
    {
        $editor = $this->editor();
        $item = $this->upload($editor, DocumentCheckTest::pdf("% A\n"), 'prices.pdf')->toArray();
        $this->created[] = $item['id'];
        $current = 'unreleased' === $state ? $item : $this->releaseDocument($editor, $item);
        $draft = DocumentCheckTest::pdf("% B\n");
        $replacement = $this->replace($editor, $current, $draft, 'prices.pdf')->toArray();

        if ('withdrawn' === $state) {
            $editor->request('POST', '/api/admin/media/' . $item['id'] . '/release', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['version' => $replacement['version'], 'released' => false]])->toArray();
        }
        $directory = $this->storage . '/private/' . $item['id'];
        $original = 'original-' . hash('sha256', $draft) . '.pdf';
        $record = $directory . '/record.json';
        $before = file_get_contents($record);
        self::assertIsString($before);
        self::assertStringContainsString($original, $before);
        unlink($directory . '/' . $original);

        $command = new CommandTester(self::getContainer()->get(StorageCheckCommand::class));

        foreach ([['--repair' => true], []] as $options) {
            self::assertSame(Command::FAILURE, $command->execute($options));
            self::assertStringContainsString('original_missing ' . $item['id'], $command->getDisplay());
            self::assertSame($before, file_get_contents($record));
        }
    }

    /** @param array<string, mixed> $item */
    private function replace(Client $client, array $item, string $content, string $name, ?string $operation = null): ResponseInterface
    {
        $path = $this->scratch . '/' . bin2hex(random_bytes(4));
        file_put_contents($path, $content);
        $parameters = ['duplicateAction' => 'replace', 'replaceId' => $item['id'], 'version' => (string) $item['version'], 'operationId' => $operation ?? Uuid::v7()->toRfc4122()];

        return $client->request('POST', '/api/admin/media', ['headers' => self::HEADERS, 'extra' => ['parameters' => $parameters, 'files' => ['file' => new UploadedFile($path, $name, test: true)]]]);
    }

    /**
     * A release as the library sends it: with the name it shows for the document. `$named` false is a client that
     * never saw one.
     *
     * @param array<string, mixed> $item
     *
     * @return array<string, mixed>
     */
    private function releaseDocument(Client $client, array $item, bool $named = true): array
    {
        $shown = $named ? $client->request('GET', '/api/admin/media/' . $item['id'])->toArray()['publicNameSuggestion'] : null;
        $response = $client->request('POST', '/api/admin/media/' . $item['id'] . '/release', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['version' => $item['version'], 'released' => true] + (\is_string($shown) ? ['publicName' => $shown] : [])]);
        self::assertSame(200, $response->getStatusCode(), $response->getContent(false));

        return $response->toArray();
    }

    private function assertDownload(ResponseInterface $response): void
    {
        self::assertSame('application/pdf', $response->getHeaders(false)['content-type'][0]);
        $this->assertDownloadHeaders($response);
    }

    /** Also on 304 and 416: whatever the status, a document is never something a browser may render. */
    private function assertDownloadHeaders(ResponseInterface $response): void
    {
        $headers = $response->getHeaders(false);
        self::assertStringStartsWith('attachment;', $headers['content-disposition'][0]);
        self::assertSame('nosniff', $headers['x-content-type-options'][0]);
        self::assertSame("default-src 'none'; sandbox", $headers['content-security-policy'][0]);
    }

    private function assets(): int
    {
        return self::getContainer()->get(EntityManagerInterface::class)->getRepository(MediaAsset::class)->count([]);
    }

    /** How many stored originals have exactly these bytes: a refused upload must leave none. */
    private function storedCopies(int $size, string $hash): int
    {
        $copies = 0;

        foreach ($this->files($this->storage . '/private/*/original*') as $file) {
            if (filesize($file) === $size && hash_file('sha256', $file) === $hash) {
                ++$copies;
            }
        }

        return $copies;
    }

    /** @return list<string> */
    private function files(string $pattern): array
    {
        $files = glob($pattern);

        return false === $files ? [] : $files;
    }

    /** @return list<string> */
    private function names(string $pattern): array
    {
        return array_map(basename(...), $this->files($pattern));
    }

    private function upload(Client $client, string $content, string $name): ResponseInterface
    {
        $path = $this->scratch . '/' . bin2hex(random_bytes(4));
        file_put_contents($path, $content);

        return $this->uploadFile($client, $path, $name);
    }

    private function uploadFile(Client $client, string $path, string $name): ResponseInterface
    {
        return $client->request('POST', '/api/admin/media', ['headers' => self::HEADERS, 'extra' => ['files' => ['file' => new UploadedFile($path, $name, 'application/pdf', test: true)]]]);
    }

    private function editor(): Client
    {
        $client = $this->guest();
        self::signInAs($client, self::staff(bin2hex(random_bytes(6)) . '@example.invalid', profiles: [Profile::Editorial]));

        return $client;
    }

    private function guest(): Client
    {
        self::getContainer()->get(SettingsSeeder::class)->seed();
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $client->getKernelBrowser()->disableReboot();

        return $client;
    }
}
