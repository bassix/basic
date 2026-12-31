<?php

declare(strict_types=1);

namespace App\Tests\Functional\Media;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Identity\Domain\Profile;
use App\Core\Media\Application\ImageLimits;
use App\Core\Media\Application\MediaAdmin;
use App\Core\Media\Application\MediaRegeneration;
use App\Core\Media\Application\MediaUploads;
use App\Core\Media\Application\MediaWriteLock;
use App\Core\Media\Application\ProcessMedia;
use App\Core\Media\Domain\MediaAsset;
use App\Core\Media\Infrastructure\DoctrineMediaAdmin;
use App\Core\Media\Infrastructure\DoctrineMediaDelivery;
use App\Core\Media\Infrastructure\DocumentImport;
use App\Core\Media\Infrastructure\GdConversion;
use App\Core\Media\Infrastructure\MediaPipeline;
use App\Core\Media\Infrastructure\MediaRegenerator;
use App\Core\Media\Infrastructure\UploadImages;
use App\Core\Media\Infrastructure\VerifiedMediaFiles;
use App\Core\Media\Presentation\Console\PruneMediaCommand;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Transaction;
use App\Core\Shared\Infrastructure\RateLimit\DbalLimiterStorage;
use App\Core\Site\Application\SiteBrandReader;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\MutableClock;
use App\Tests\Support\StaffAccounts;
use App\Tests\Support\StorageRecords;
use Doctrine\ORM\EntityManagerInterface;
use Monolog\Handler\TestHandler;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Psr\Log\LoggerInterface;
use Psr\Log\NullLogger;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Tester\CommandTester;
use Symfony\Component\Filesystem\Filesystem;
use Symfony\Component\HttpFoundation\File\UploadedFile;
use Symfony\Component\HttpFoundation\FileBag;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Messenger\Bridge\Doctrine\Transport\DoctrineTransport;
use Symfony\Component\Messenger\MessageBusInterface;
use Symfony\Component\RateLimiter\RateLimiterFactory;
use Symfony\Component\Uid\Uuid;
use Symfony\Contracts\HttpClient\ResponseInterface;

#[Group('critical')]
final class MediaUploadTest extends ApiTestCase
{
    use StaffAccounts;

    // The configured test origin differs from the HTTPS transport used for the secure session cookie.
    private const array HEADERS = ['Accept' => 'application/json', 'Origin' => 'http://localhost', 'Content-Type' => 'multipart/form-data', 'X-Requested-With' => 'XMLHttpRequest'];
    #[\Override]
    protected static ?bool $alwaysBootKernel = true;
    private string $storage = '';
    private ?MediaPipeline $pipeline = null;
    private ?MediaRegenerator $regenerator = null;

    protected function tearDown(): void
    {
        if ('' !== $this->storage) {
            new Filesystem()->remove($this->storage);
        }
        parent::tearDown();
    }

    /** @return iterable<string, array{Profile}> */
    public static function uploadProfiles(): iterable
    {
        yield 'admin' => [Profile::Admin];

        yield 'editorial' => [Profile::Editorial];
    }

    #[DataProvider('uploadProfiles')]
    public function testUploadAndPollPolyglotWithoutPublishingItsPayload(Profile $profile): void
    {
        $client = $this->client();
        self::signInAs($client, self::staff('upload-canary@example.org', profiles: [$profile]));
        $temporary = $this->storage . '/multipart-upload';
        copy($this->fixture(), $temporary);
        $response = $this->upload($client, $temporary);
        self::assertSame(202, $response->getStatusCode());
        $item = $response->toArray();
        self::assertSame('processing', $item['status']);
        self::assertSame('image', $item['kind']);
        self::assertArrayHasKey('formerFolderName', $item);
        self::assertNull($item['formerFolderName']);
        self::assertSame('filename-canary.png', $item['filename']);
        self::assertSame(['en' => 'filename canary'], $item['title']);
        self::assertSame(filesize($this->fixture()), $item['originalBytes']);
        self::assertSame('image/png', $item['mime']);
        self::assertSame(self::getContainer()->get(Clock::class)->now()->format(DATE_ATOM), $item['uploadedAt']);
        self::assertStringContainsString('"caption":{}', $response->getContent());
        self::assertSame([], $item['variants']);
        self::assertSame(1, $item['version']);
        self::assertNull($item['key']);
        // The file name gives the title and nothing else: no alt text is written that nobody chose (#2598).
        self::assertSame([], $item['alt']);
        $location = '/api/admin/media/' . $item['id'];
        self::assertSame([$location], $response->getHeaders()['location']);
        self::assertStringContainsString('no-store', $response->getHeaders()['cache-control'][0]);
        self::assertFileExists($this->storage . '/private/' . $item['id'] . '/original.png');
        self::assertSame([], glob($this->storage . '/public/*'));
        self::assertSame(1, $this->queue()->getMessageCount());
        // Inspect the upload audit before polling resets the request's test log handler.
        $logs = self::getContainer()->get('monolog.handler.main');
        self::assertInstanceOf(TestHandler::class, $logs);
        $events = array_values(array_filter($logs->getRecords(), static fn (\Monolog\LogRecord $record): bool => 'media_upload' === ($record->context['event'] ?? null)));
        self::assertCount(1, $events);
        self::assertSame(['event' => 'media_upload', 'type' => 'image', 'bytes' => filesize($this->fixture()), 'result' => 'processing'], $events[0]->context);
        self::assertSame('processing', $client->request('GET', $location)->toArray()['status']);
        self::assertNotNull($this->pipeline);
        ($this->pipeline)(new ProcessMedia($item['id']));
        $readyResponse = $client->request('GET', $location);
        $ready = $readyResponse->toArray();
        self::assertSame('ready', $ready['status']);
        self::assertSame([8, 8], [$ready['width'], $ready['height']]);
        self::assertCount(1, $ready['variants']);
        $path = $this->storage . '/public/' . substr($ready['variants'][0]['url'], strlen('/media/'));
        self::assertStringNotContainsString('MEDIA_CANARY', (string) file_get_contents($path));

        foreach (['private', 'hash', 'upload-canary', $this->storage] as $canary) {
            self::assertStringNotContainsString($canary, $readyResponse->getContent());
        }
        self::assertStringContainsString('no-store', $readyResponse->getHeaders()['cache-control'][0]);
    }

    /** @return iterable<string, array{?Profile, array<string, string>, bool}> */
    public static function rejectedGates(): iterable
    {
        yield 'no session' => [null, self::HEADERS, false];

        yield 'permission' => [Profile::Contact, self::HEADERS, false];

        foreach (['https://evil.invalid', 'https://localhost', 'http://localhost:444'] as $origin) {
            yield $origin => [Profile::Admin, ['Origin' => $origin] + self::HEADERS, true];
        }

        foreach ([['Origin' => 'http://localhost/'], ['Origin' => 'null'], ['Origin' => ''], ['X-Requested-With' => ''], ['X-Requested-With' => 'xmlhttprequest'], ['Content-Type' => 'application/json'], ['Content-Type' => 'text/plain']] as $i => $headers) {
            yield 'headers ' . $i => [Profile::Admin, array_replace(self::HEADERS, $headers), false];
        }
    }

    /** @param array<string, string> $headers
     */
    #[DataProvider('rejectedGates')]
    public function testGatesRejectBeforeReadingFilesAndLeaveNoData(?Profile $profile, array $headers, bool $foreign): void
    {
        $client = $this->client();

        if ($profile instanceof Profile) {
            self::signInAs($client, self::staff('gate@example.org', profiles: [$profile]));
        }
        $cookies = [];

        foreach ($client->getKernelBrowser()->getCookieJar()->all() as $cookie) {
            $cookies[$cookie->getName()] = $cookie->getValue();
        }
        $request = new class() extends Request {
            public int $bodyReads = 0;

            public function getContent(bool $asResource = false): mixed
            {
                ++$this->bodyReads;

                throw new \LogicException('The upload gate read the body.');
            }
        };
        $request->initialize(cookies: $cookies, server: ['REQUEST_URI' => '/api/admin/media', 'REQUEST_METHOD' => 'POST', 'SERVER_NAME' => 'localhost', 'SERVER_PORT' => 443, 'HTTPS' => 'on']);
        $request->headers->add($headers);
        $files = new class() extends FileBag {
            public int $reads = 0;

            public function get(string $key, mixed $default = null): mixed
            {
                ++$this->reads;

                throw new \LogicException('The upload gate read the file bag.');
            }
        };
        // Inject the read spy without invoking the deprecated Request property setter.
        new \ReflectionProperty(Request::class, 'files')->setRawValue($request, $files);
        self::assertNotNull(self::$kernel);
        $response = self::$kernel->handle($request);
        self::assertSame(403, $response->getStatusCode());
        $expected = ['type' => 'about:blank', 'title' => 'Forbidden', 'status' => 403, 'detail' => 'Access to this resource is not allowed.'];

        if ($foreign) {
            $expected += ['code' => 'origin_refused', 'origin' => 'http://localhost'];
        }
        self::assertSame(json_encode($expected, \JSON_THROW_ON_ERROR|\JSON_UNESCAPED_SLASHES), $response->getContent());
        self::assertSame(0, $files->reads);
        self::assertSame(0, $request->bodyReads);
        $this->assertNoUpload();
    }

    public function testPollingIsProtectedAndMissingItemsAre404(): void
    {
        $client = $this->client();
        self::assertSame(401, $client->request('GET', '/api/admin/media/missing')->getStatusCode());
        self::signInAs($client, self::staff('contact@example.org', profiles: [Profile::Contact]));
        self::assertSame(403, $client->request('GET', '/api/admin/media/missing')->getStatusCode());
        self::signInAs($client, self::staff('admin@example.org'));
        self::assertSame(404, $client->request('GET', '/api/admin/media/missing')->getStatusCode());
        $this->assertNoUpload();
    }

    public function testDecodeFailurePollsAsASafeCode(): void
    {
        $client = $this->client();
        self::signInAs($client, self::staff('failed@example.org'));
        $path = $this->storage . '/truncated.png';
        file_put_contents($path, substr((string) file_get_contents($this->fixture()), 0, 33));
        $item = $this->upload($client, $path)->toArray();
        self::assertNotNull($this->pipeline);
        ($this->pipeline)(new ProcessMedia($item['id']));
        $failed = $client->request('GET', '/api/admin/media/' . $item['id'])->toArray();
        self::assertSame('failed', $failed['status']);
        self::assertSame(['code' => 'image_invalid'], $failed['error']);
        self::assertSame([], $failed['variants']);
        self::assertSame([], glob($this->storage . '/public/*'));
    }

    /** @return iterable<string, array{string, string, int}> */
    public static function invalidFiles(): iterable
    {
        yield 'executable' => ['text', 'image.png', 415];

        yield 'extension mismatch' => ['valid', 'image.jpg', 415];

        yield 'oversized' => ['size', 'image.png', 413];

        yield 'edge limit' => ['edge', 'image.png', 422];

        yield 'pixel limit' => ['pixels', 'image.png', 422];
    }

    #[DataProvider('invalidFiles')]
    public function testInvalidFilesCreateNeitherAssetNorWork(string $kind, string $name, int $status): void
    {
        $client = $this->client();
        self::signInAs($client, self::staff('invalid@example.org'));
        $path = $this->storage . '/input';
        $bytes = (string) file_get_contents($this->fixture());
        $bytes = match ($kind) {
            'text'   => '<?php echo "MEDIA_CANARY";',
            'edge'   => substr_replace($bytes, pack('NN', 8193, 8), 16, 8),
            'pixels' => substr_replace($bytes, pack('NN', 8192, 8192), 16, 8),
            default  => $bytes,
        };
        file_put_contents($path, $bytes);

        if ('size' === $kind) {
            $handle = fopen($path, 'r+');
            self::assertIsResource($handle);
            ftruncate($handle, ImageLimits::BYTES + 1);
            fclose($handle);
        }
        self::assertSame($status, $this->upload($client, $path, $name)->getStatusCode());
        $this->assertNoUpload();
    }

    /** @return iterable<string, array{int, int}> */
    public static function uploadByteLimits(): iterable
    {
        yield '15 MiB is accepted' => [15 * 1024 * 1024, 202];

        yield '21 MiB is JSON 413' => [21 * 1024 * 1024, 413];
    }

    #[DataProvider('uploadByteLimits')]
    public function testDocumentedUploadByteLimits(int $bytes, int $status): void
    {
        if ($bytes < 1) {
            self::fail('The upload fixture size must be positive.');
        }
        $client = $this->client();
        self::signInAs($client, self::staff('body-limit-canary@example.org'));
        $path = $this->storage . '/camera.png';
        self::assertTrue(copy($this->fixture(), $path));
        $handle = fopen($path, 'r+');
        self::assertIsResource($handle);
        self::assertTrue(ftruncate($handle, $bytes));
        fclose($handle);
        // Exercise the application with an already parsed upload; BrowserKit otherwise emulates the host CLI's ini.
        // The real nginx/FPM boundary is proved separately with the repository's app.ini (#711).
        $request = Request::create(
            'https://localhost/api/admin/media',
            'POST',
            cookies: $client->getKernelBrowser()->getCookieJar()->allValues('https://localhost'),
            files: ['file' => new UploadedFile($path, 'camera.png', test: true)],
            server: ['HTTP_ACCEPT' => 'application/json', 'HTTP_ORIGIN' => self::HEADERS['Origin'], 'CONTENT_TYPE' => 'multipart/form-data', 'HTTP_X_REQUESTED_WITH' => 'XMLHttpRequest'],
        );
        self::assertNotNull(self::$kernel);
        $response = self::$kernel->handle($request);
        self::assertSame($status, $response->getStatusCode());
        self::assertStringContainsString('no-store', $response->headers->get('Cache-Control') ?? '');
        $content = $response->getContent();
        self::assertIsString($content);
        $item = json_decode($content, true, flags: JSON_THROW_ON_ERROR);
        self::assertIsArray($item);

        if (413 === $status) {
            self::assertStringStartsWith('application/problem+json', $response->headers->get('Content-Type') ?? '');
            self::assertSame(413, $item['status']);
            $this->assertNoUpload();

            return;
        }
        self::assertSame('processing', $item['status']);
        self::assertIsString($item['id']);
        self::assertSame($bytes, filesize($this->storage . '/private/' . $item['id'] . '/original.png'));
        self::assertSame(1, $this->entities()->getRepository(MediaAsset::class)->count([]));
        self::assertSame(1, $this->queue()->getMessageCount());
        self::assertSame([], glob($this->storage . '/public/*'));
    }

    public function testQuotaPersistsAcrossRequestsAndIsPerAccount(): void
    {
        $client = $this->client(quota: (int) filesize($this->fixture()));
        self::signInAs($client, self::staff('quota@example.org'));
        self::assertSame(202, $this->upload($client)->getStatusCode());
        $response = $this->upload($client, headers: ['X-Forwarded-For' => '198.51.100.42']);
        self::assertSame(429, $response->getStatusCode());
        self::assertSame('rate_limited', $response->toArray(false)['code']);
        self::assertGreaterThan(0, (int) $response->getHeaders(false)['retry-after'][0]);
        self::assertSame(1, $this->entities()->getRepository(MediaAsset::class)->count([]));
        self::assertSame(1, $this->queue()->getMessageCount());
        self::signInAs($client, self::staff('other@example.org'));
        self::assertSame(202, $this->upload($client)->getStatusCode());
        self::assertSame(2, $this->entities()->getRepository(MediaAsset::class)->count([]));
        self::assertSame(2, $this->queue()->getMessageCount());
    }

    public function testReserveExhaustionReturns507BeforeCreatingAPrivateSnapshot(): void
    {
        $client = $this->client(reserve: PHP_INT_MAX - ImageLimits::BYTES * 8);
        self::signInAs($client, self::staff('disk@example.org'));
        self::assertSame(507, $this->upload($client)->getStatusCode());
        $this->assertNoUpload();
    }

    public function testMultipartRequiresExactlyOneFileAndReportsPhpSizeErrors(): void
    {
        $client = $this->client();
        self::signInAs($client, self::staff('multipart@example.org'));
        $file = new UploadedFile($this->fixture(), 'image.png', test: true);

        foreach ([[], ['file' => [$file]], ['file' => $file, 'second' => $file]] as $files) {
            $response = $client->request('POST', '/api/admin/media', ['headers' => self::HEADERS, 'extra' => ['files' => $files]]);
            self::assertSame(422, $response->getStatusCode());
        }
        $oversized = new UploadedFile('', 'image.png', error: UPLOAD_ERR_INI_SIZE, test: true);
        $response = $client->request('POST', '/api/admin/media', ['headers' => self::HEADERS, 'extra' => ['files' => ['file' => $oversized]]]);
        self::assertSame(413, $response->getStatusCode());
        $this->assertNoUpload();
    }

    public function testUploadDestinationIsPersistedBeforeDispatchAndUnknownFolderHasNoSideEffects(): void
    {
        $client = $this->client();
        self::signInAs($client, self::staff('folder-upload@example.org'));
        $unknown = $client->request('POST', '/api/admin/media', ['headers' => self::HEADERS, 'extra' => ['parameters' => ['folderId' => Uuid::v7()->toRfc4122()], 'files' => ['file' => new UploadedFile($this->fixture(), 'Grüße.png', test: true)]]]);
        self::assertSame(404, $unknown->getStatusCode());
        $this->assertNoUpload();
        $folder = new \App\Core\Media\Domain\MediaFolder(Uuid::v7()->toRfc4122(), null, 'Uploads', new \DateTimeImmutable());
        $this->entities()->persist($folder);
        $this->entities()->flush();
        $response = $client->request('POST', '/api/admin/media', ['headers' => self::HEADERS, 'extra' => ['parameters' => ['folderId' => $folder->id], 'files' => ['file' => new UploadedFile($this->fixture(), 'Grüße.png', test: true)]]]);
        self::assertSame(202, $response->getStatusCode());
        $item = $response->toArray();
        self::assertSame($folder->id, $item['folderId']);
        self::assertSame(['en' => 'Grüße'], $item['title']);
        self::assertSame($folder->id, $this->entities()->getConnection()->fetchOne('SELECT folder_id FROM media_asset WHERE id = ?', [$item['id']]));
        self::assertSame(1, $this->queue()->getMessageCount());
        self::assertFileExists($this->storage . '/private/' . $item['id'] . '/original.png');
    }

    public function testPlainDuplicateUploadCreatesANewAsset(): void
    {
        $client = $this->client();
        self::signInAs($client, self::staff('plain-duplicate@example.org'));
        $first = $this->upload($client)->toArray();
        $response = $this->upload($client);
        self::assertSame(202, $response->getStatusCode());
        $copy = $response->toArray();
        self::assertNotSame($first['id'], $copy['id']);
        self::assertSame(2, $this->entities()->getRepository(MediaAsset::class)->count([]));
        self::assertSame(2, $this->queue()->getMessageCount());
        self::assertFileExists($this->storage . '/private/' . $copy['id'] . '/original.png');
    }

    public function testDuplicateHasOnlyTheOldestReadableCandidateAndNoCreation(): void
    {
        $client = $this->client();
        self::signInAs($client, self::staff('duplicate@example.org'));
        $first = $this->upload($client, name: 'first.png')->toArray();
        $response = $this->upload($client, name: 'second.png', parameters: ['duplicateAction' => 'detect']);
        self::assertSame(409, $response->getStatusCode());
        self::assertSame('application/problem+json', $response->getHeaders(false)['content-type'][0]);
        self::assertStringContainsString('no-store', $response->getHeaders(false)['cache-control'][0]);
        self::assertSame(['id' => $first['id'], 'filename' => 'first.png', 'version' => 1, 'trashed' => false, 'canReplace' => true], $response->toArray(false)['duplicate']);
        self::assertStringNotContainsString((string) hash_file('sha256', $this->fixture()), $response->getContent(false));
        self::assertSame(1, $this->entities()->getRepository(MediaAsset::class)->count([]));
        self::assertSame(1, $this->queue()->getMessageCount());
        $directories = glob($this->storage . '/private/*');
        self::assertIsArray($directories);
        self::assertCount(1, $directories);
    }

    public function testTrashedImageAndDocumentRemainReadableDuplicatesAndCannotBeReplaced(): void
    {
        $client = $this->client();
        self::signInAs($client, self::staff('trash-duplicate@example.org'));
        $parameters = ['duplicateAction' => 'detect', 'operationId' => Uuid::v7()->toRfc4122()];
        $first = $this->upload($client, parameters: $parameters)->toArray();
        self::assertNotNull($this->pipeline);
        ($this->pipeline)(new ProcessMedia($first['id']));
        $asset = $this->entities()->find(MediaAsset::class, $first['id']);
        self::assertNotNull($asset);
        $asset->trash(['kind' => 'test-trash']);
        $this->entities()->flush();
        $before = $asset->toItem();
        $files = glob($this->storage . '/private/' . $asset->id . '/*');
        $response = $this->upload($client, parameters: ['duplicateAction' => 'detect']);
        self::assertSame(409, $response->getStatusCode());
        self::assertSame(['id' => $asset->id, 'filename' => 'filename-canary.png', 'version' => $before['version'], 'trashed' => true, 'canReplace' => false], $response->toArray(false)['duplicate']);
        $replayed = $this->upload($client, parameters: $parameters);
        self::assertSame(409, $replayed->getStatusCode());
        self::assertSame($response->toArray(false)['duplicate'], $replayed->toArray(false)['duplicate']);
        self::assertSame(409, $this->upload($client, parameters: $this->replacementParameters($before))->getStatusCode());
        $keepBoth = $this->upload($client, parameters: ['duplicateAction' => 'keep_both', 'operationId' => Uuid::v7()->toRfc4122()]);
        self::assertSame(409, $keepBoth->getStatusCode());
        self::assertSame('state_conflict', $keepBoth->toArray(false)['code']);
        self::assertSame(1, $this->entities()->getRepository(MediaAsset::class)->count([]));
        self::assertSame($before, $asset->toItem());
        self::assertSame($files, glob($this->storage . '/private/' . $asset->id . '/*'));
        $pdf = $this->storage . '/duplicate.pdf';
        file_put_contents($pdf, "%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\nstartxref\n0\n%%EOF\n");
        $document = $this->upload($client, $pdf, 'document.pdf')->toArray();
        $stored = $this->entities()->find(MediaAsset::class, $document['id']);
        self::assertNotNull($stored);
        $stored->trash(['kind' => 'test-trash']);
        $this->entities()->flush();
        $response = $this->upload($client, $pdf, 'document.pdf', parameters: ['duplicateAction' => 'detect']);
        self::assertSame(409, $response->getStatusCode());
        self::assertSame(['id' => $stored->id, 'filename' => 'document.pdf', 'version' => $stored->version, 'trashed' => true, 'canReplace' => false], $response->toArray(false)['duplicate']);
        self::assertSame(2, $this->entities()->getRepository(MediaAsset::class)->count([]));
        self::assertSame('document', $stored->kind);
        self::assertTrue($stored->trashed);
    }

    public function testHiddenMatchesAreAbsentFromResponseAndUploadAudit(): void
    {
        $authorization = self::createStub(\Symfony\Component\Security\Core\Authorization\AuthorizationCheckerInterface::class);
        $authorization->method('isGranted')->willReturn(false);
        $client = $this->client(authorization: $authorization);
        self::signInAs($client, self::staff('hidden@example.org'));
        $hidden = $this->upload($client, name: 'hidden-canary-1582.png')->toArray();
        $response = $this->upload($client, name: 'visible.png', parameters: ['duplicateAction' => 'detect']);
        self::assertSame(202, $response->getStatusCode());
        self::assertNotSame($hidden['id'], $response->toArray()['id']);
        self::assertStringNotContainsString('hidden-canary-1582', $response->getContent());
        self::assertStringNotContainsString($hidden['id'], $response->getContent());
        self::assertSame(2, $this->entities()->getRepository(MediaAsset::class)->count([]));
        $logs = self::getContainer()->get('monolog.handler.main');
        self::assertInstanceOf(TestHandler::class, $logs);

        foreach ($logs->getRecords() as $record) {
            self::assertStringNotContainsString('hidden-canary-1582', json_encode($record->context, JSON_THROW_ON_ERROR));
            self::assertStringNotContainsString($hidden['id'], json_encode($record->context, JSON_THROW_ON_ERROR));
        }
    }

    public function testKeepBothReplayCreatesOneCopyInItsCapturedFolder(): void
    {
        $client = $this->client();
        self::signInAs($client, self::staff('replay@example.org'));
        $original = $this->upload($client)->toArray();
        $folder = new \App\Core\Media\Domain\MediaFolder(Uuid::v7()->toRfc4122(), null, 'Chosen', new \DateTimeImmutable());
        $this->entities()->persist($folder);
        $this->entities()->flush();
        $parameters = ['duplicateAction' => 'keep_both', 'operationId' => Uuid::v7()->toRfc4122(), 'folderId' => $folder->id];
        $copy = $this->upload($client, parameters: $parameters)->toArray();
        $replayed = $this->upload($client, parameters: $parameters)->toArray();
        self::assertSame($copy['id'], $replayed['id']);
        self::assertNotSame($original['id'], $copy['id']);
        self::assertSame($folder->id, $copy['folderId']);
        self::assertSame(2, $this->entities()->getRepository(MediaAsset::class)->count([]));
        self::assertSame(2, $this->queue()->getMessageCount());
        $directories = glob($this->storage . '/private/*');
        self::assertIsArray($directories);
        self::assertCount(2, $directories);
        self::assertSame(422, $this->upload($client, parameters: ['duplicateAction' => 'replace'])->getStatusCode());
        self::assertSame(422, $this->upload($client, parameters: ['duplicateAction' => 'keep_both'])->getStatusCode());
        self::assertSame(2, $this->entities()->getRepository(MediaAsset::class)->count([]));
    }

    public function testReplacePreservesIdentityMetadataAndPagePostBlockReferencesAndIsReplaySafe(): void
    {
        $this->replacePreservingMetadata();
    }

    public function testReplacementWithDisabledLanguages(): void
    {
        $original = $_SERVER['APP_LOCALES'] ?? null;

        try {
            $_SERVER['APP_LOCALES'] = '["en"]';
            $this->replacePreservingMetadata();
        } finally {
            unset($_SERVER['APP_LOCALES']);

            if (null !== $original) {
                $_SERVER['APP_LOCALES'] = $original;
            }
        }
    }

    public function testReplaceRequiresWriteOnTheTargetEvenWithUploadPermission(): void
    {
        $authorization = self::createStub(\Symfony\Component\Security\Core\Authorization\AuthorizationCheckerInterface::class);
        $permissions = new \stdClass();
        $permissions->canWrite = false;
        $authorization->method('isGranted')->willReturnCallback(static fn (mixed $action, mixed $target = null): bool => 'media.update' !== $action || $permissions->canWrite);
        $client = $this->client(authorization: $authorization);
        self::signInAs($client, self::staff('replace-denied@example.org'));
        $item = $this->readyUpload($client);
        $before = $this->entities()->getConnection()->fetchAssociative('SELECT * FROM media_asset WHERE id = ?', [$item['id']]);
        $response = $this->upload($client, parameters: $this->replacementParameters($item));
        self::assertSame(403, $response->getStatusCode());
        self::assertStringNotContainsString($item['id'], $response->getContent(false));
        self::assertSame($before, $this->entities()->getConnection()->fetchAssociative('SELECT * FROM media_asset WHERE id = ?', [$item['id']]));
        self::assertSame([], glob($this->storage . '/private/' . $item['id'] . '/original-*'));
        self::assertSame(1, $this->queue()->getMessageCount());
        $permissions->canWrite = true;
        $parameters = $this->replacementParameters($item);
        self::assertSame(202, $this->upload($client, parameters: $parameters)->getStatusCode());
        $queued = $this->entities()->getConnection()->fetchAssociative('SELECT * FROM media_asset WHERE id = ?', [$item['id']]);
        $permissions->canWrite = false;
        self::assertSame(403, $this->upload($client, parameters: $parameters)->getStatusCode());
        self::assertSame($queued, $this->entities()->getConnection()->fetchAssociative('SELECT * FROM media_asset WHERE id = ?', [$item['id']]));
        self::assertSame(2, $this->queue()->getMessageCount());
    }

    public function testReplaceRejectsStaleVersionsBeforeWritingOrDispatching(): void
    {
        $client = $this->client();
        self::signInAs($client, self::staff('replace-stale@example.org'));
        $item = $this->readyUpload($client);
        $asset = $this->entities()->find(MediaAsset::class, $item['id']);
        self::assertNotNull($asset);
        $asset->incrementVersion();
        $this->entities()->flush();
        $before = $asset->toItem();
        $response = $this->upload($client, parameters: $this->replacementParameters($item));
        self::assertSame(409, $response->getStatusCode());
        self::assertSame('version_conflict', $response->toArray(false)['code']);
        self::assertSame($before, $asset->toItem());
        self::assertSame([], glob($this->storage . '/private/' . $item['id'] . '/original-*'));
        self::assertSame(1, $this->queue()->getMessageCount());
    }

    public function testReactivatedOriginalGetsFullRetentionAfterFailedDateWrite(): void
    {
        $client = $this->client();
        self::signInAs($client, self::staff('reactivate@example.org'));
        $item = $this->readyUpload($client);
        $id = $item['id'];
        $folder = $this->storage . '/private/' . $id . '/';
        $dates = $folder . 'retention.json';
        $incoming = $this->storage . '/incoming.png';

        // Use two versioned originals so returning to A really reuses the same path.
        $replace = function (bool $useFirst) use ($client, &$item, $incoming, $id): void {
            $width = $useFirst ? 12 : 16;
            $image = imagecreatetruecolor($width, 6);
            self::assertNotFalse($image);
            imagepng($image, $incoming);
            self::assertSame(202, $this->upload($client, $incoming, parameters: $this->replacementParameters($item))->getStatusCode());
            $this->finishReplacement($id);
            $item = $client->request('GET', '/api/admin/media/' . $id)->toArray();
            self::assertSame('succeeded', $item['regeneration']['status']);
            self::assertSame($width, $item['width']);
        };
        $replace(useFirst: true);
        $first = 'original-' . hash_file('sha256', $incoming) . '.png';
        $replace(useFirst: false);
        $map = json_decode((string) file_get_contents($dates), true, flags: JSON_THROW_ON_ERROR);
        self::assertArrayHasKey($first, $map);
        $map[$first] = time() - 31 * 86400;
        $old = json_encode($map, JSON_THROW_ON_ERROR);
        file_put_contents($dates, $old);

        mkdir($dates . '.tmp');
        $replace(useFirst: true);
        rmdir($dates . '.tmp');
        self::assertSame($old, file_get_contents($dates));
        $replace(useFirst: false);

        $records = StorageRecords::at($this->entities(), $this->storage);
        self::assertSame(0, $records->prune(30)['count']);
        self::assertFileExists($folder . $first);
    }

    public function testOriginalsSurviveSuccessiveReplacementsAndFailure(): void
    {
        $client = $this->client();
        self::signInAs($client, self::staff('retain@example.org'));
        $item = $this->readyUpload($client);
        $id = $item['id'];
        $folder = $this->storage . '/private/' . $id . '/';
        $initial = file_get_contents($this->fixture());
        self::assertIsString($initial);
        $expected = [$folder . 'original.png' => $initial];
        $incoming = $this->storage . '/incoming.png';

        foreach ([12, 16] as $width) {
            $image = imagecreatetruecolor($width, 6);
            self::assertNotFalse($image);
            imagepng($image, $incoming);
            $bytes = file_get_contents($incoming);
            self::assertIsString($bytes);
            $expected[$folder . 'original-' . hash('sha256', $bytes) . '.png'] = $bytes;
            self::assertSame(202, $this->upload($client, $incoming, parameters: $this->replacementParameters($item))->getStatusCode());
            $this->finishReplacement($id);
            $item = $client->request('GET', '/api/admin/media/' . $id)->toArray();
            self::assertSame('succeeded', $item['regeneration']['status']);
            self::assertSame($width, $item['width']);
        }

        [$first, $second, $active] = array_keys($expected);
        $record = $folder . 'record.json';
        $current = file_get_contents($record);
        self::assertIsString($current);
        self::assertSame(basename($active), json_decode($current, true, flags: JSON_THROW_ON_ERROR)['original']);

        foreach ($expected as $path => $bytes) {
            self::assertFileExists($path);
            self::assertSame($bytes, file_get_contents($path));
        }

        $invalid = substr($initial, 0, 33);
        file_put_contents($incoming, $invalid);
        self::assertSame(202, $this->upload($client, $incoming, parameters: $this->replacementParameters($item))->getStatusCode());
        $pending = $folder . 'original-' . hash('sha256', $invalid) . '.png';
        $old = time() - 31 * 86400;
        touch($active, $old);
        touch($pending, $old);
        $command = new CommandTester(new PruneMediaCommand(StorageRecords::at($this->entities(), $this->storage), 'prod'));
        self::assertSame(Command::SUCCESS, $command->execute(['--force' => true]));
        self::assertStringContainsString('Removed 0 original(s), 0 bytes', $command->getDisplay());
        self::assertSame($invalid, file_get_contents($pending));

        for ($attempt = 0; $attempt < 3; ++$attempt) {
            $this->finishReplacement($id);
        }
        $failed = $client->request('GET', '/api/admin/media/' . $id)->toArray();
        self::assertSame('failed', $failed['regeneration']['status']);
        self::assertSame($current, file_get_contents($record));

        foreach ($expected as $path => $bytes) {
            self::assertSame($bytes, file_get_contents($path));
        }

        touch($second, $old);
        self::assertSame(Command::SUCCESS, $command->execute(['--force' => true]));
        self::assertFileExists($second);
        $dates = $folder . 'retention.json';
        $retention = json_decode((string) file_get_contents($dates), true, flags: JSON_THROW_ON_ERROR);
        self::assertArrayHasKey(basename($first), $retention);
        self::assertArrayHasKey(basename($second), $retention);
        $retention[basename($second)] = $old;
        file_put_contents($dates, json_encode($retention, JSON_THROW_ON_ERROR));
        $link = $folder . 'original-' . str_repeat('a', 64) . '.png';
        symlink($second, $link);
        $unknown = $folder . 'original-spare.png';
        file_put_contents($unknown, 'unrelated');
        touch($unknown, $old);
        file_put_contents($record, '{}');
        self::assertSame(Command::SUCCESS, $command->execute(['--force' => true]));
        self::assertFileExists($second);
        file_put_contents($record, $current);
        self::assertSame(Command::INVALID, $command->execute([]));
        self::assertSame(Command::INVALID, $command->execute(['--force' => true, '--older-than' => '-1']));
        self::assertSame(Command::SUCCESS, $command->execute(['--force' => true, '--older-than' => '32']));
        self::assertFileExists($second);
        self::assertSame(Command::SUCCESS, $command->execute(['--force' => true, '--older-than' => '30']));
        self::assertStringContainsString(sprintf('Removed 1 original(s), %d bytes', strlen($expected[$second])), $command->getDisplay());
        self::assertFileDoesNotExist($second);
        self::assertTrue(is_link($link));
        self::assertSame('unrelated', file_get_contents($unknown));
        self::assertFileExists($first);
        touch($first, $old);
        $retention[basename($first)] = $old;
        unset($retention[basename($second)]);
        file_put_contents($dates, json_encode($retention, JSON_THROW_ON_ERROR));
        self::assertSame(Command::SUCCESS, $command->execute(['--force' => true]));
        self::assertFileDoesNotExist($first);
        self::assertSame($invalid, file_get_contents($pending));
        self::assertSame($expected[$active], file_get_contents($active));
        self::assertSame($current, file_get_contents($record));
        self::assertSame(200, $client->request('GET', $item['originalUrl'])->getStatusCode());
        self::assertSame($expected[$active], $client->getKernelBrowser()->getInternalResponse()->getContent());
    }

    /** @return iterable<string, array{bool, bool}> */
    public static function interruptedReplacements(): iterable
    {
        yield 'queued' => [false, false];

        yield 'processing' => [true, false];

        yield 'missing submission' => [true, true];
    }

    #[DataProvider('interruptedReplacements')]
    public function testInterruptedReplacementRetriesTheSubmittedImage(bool $claimed, bool $missing): void
    {
        $clock = new MutableClock();
        $client = $this->client(clock: $clock);
        $worker = $this->regenerator;
        self::assertNotNull($worker);
        self::getContainer()->set(MediaRegeneration::class, $worker);
        self::signInAs($client, self::staff('replace-retry@example.org'));
        $item = $this->readyUpload($client);
        $url = '/api/admin/media/' . $item['id'];
        $incoming = $this->storage . '/incoming.jpg';
        $image = imagecreatetruecolor(12, 6);
        self::assertNotFalse($image);
        imagejpeg($image, $incoming);
        $bytes = file_get_contents($incoming);
        self::assertIsString($bytes);
        $hash = hash('sha256', $bytes);
        self::assertSame(202, $this->upload($client, $incoming, 'incoming.jpg', parameters: $this->replacementParameters($item))->getStatusCode());
        $asset = $this->entities()->find(MediaAsset::class, $item['id']);
        self::assertNotNull($asset);
        self::assertNotNull($asset->regeneration);
        $old = new \App\Core\Media\Application\RegenerateImage($asset->id, $asset->regeneration['generation']);

        if ($claimed) {
            self::assertTrue($asset->startRegeneration($old->generation, $clock->now()->getTimestamp()));
            $this->entities()->flush();
        }

        if ($missing) {
            unlink($this->storage . '/private/' . $asset->id . '/original-' . $hash . '.jpg');
        }

        $pending = $client->request('GET', $url)->toArray();
        $options = ['headers' => ['Origin' => 'http://localhost'], 'json' => ['version' => $pending['version']]];
        $clock->advance(299);
        self::assertSame(409, $client->request('POST', $url . '/regenerate', $options)->getStatusCode());
        $clock->advance(1);
        self::assertSame(202, $client->request('POST', $url . '/regenerate', $options)->getStatusCode());
        $retry = $client->request('GET', $url)->toArray();
        $worker($old);
        self::assertSame($retry, $client->request('GET', $url)->toArray());
        $this->finishReplacement($asset->id);
        $result = $client->request('GET', $url)->toArray();
        $worker($old);
        self::assertSame($result, $client->request('GET', $url)->toArray());
        $current = $this->entities()->find(MediaAsset::class, $asset->id);
        self::assertNotNull($current);
        self::assertNotSame($old->generation, $current->regeneration['generation'] ?? null);
        self::assertNull($result['publicUrl']);

        if ($missing) {
            // The unversioned PNG still exists, but its hash cannot satisfy the JPEG submission.
            self::assertSame(['failed', 'original_changed'], [$result['regeneration']['status'], $result['regeneration']['error']]);
            $bytes = file_get_contents($this->fixture());
            self::assertIsString($bytes);
        } else {
            self::assertSame('succeeded', $result['regeneration']['status']);
            self::assertSame($hash, $current->hash);
            self::assertSame(['image/jpeg', strlen($bytes)], [$result['mime'], $result['originalBytes']]);
        }
        self::assertSame(200, $client->request('GET', $result['originalUrl'])->getStatusCode());
        self::assertSame($bytes, $client->getKernelBrowser()->getInternalResponse()->getContent());
    }

    public function testReplacementActivatesVerifiedContentAndKeepsOldPublicUrlsUntilRevocation(): void
    {
        $client = $this->client();
        self::signInAs($client, self::staff('replace-public@example.org'));
        $item = $this->readyUpload($client);
        $asset = $this->entities()->find(MediaAsset::class, $item['id']);
        self::assertNotNull($asset);
        $asset->alt = ['en' => 'A picture'];
        $asset->decideRelease(new VerifiedMediaFiles($this->storage)->variants($asset->id, $asset->hash, $asset->variants), ['approval' => 'test']);
        $this->entities()->flush();
        $before = $asset->toItem();
        $oldUrl = $before['publicUrl'];
        self::assertIsString($oldUrl);
        self::assertSame(200, $client->request('GET', $oldUrl)->getStatusCode());
        $oldBytes = $client->getKernelBrowser()->getInternalResponse()->getContent();
        $incoming = $this->storage . '/replacement.jpg';
        $image = imagecreatetruecolor(12, 6);
        self::assertNotFalse($image);
        imagefill($image, 0, 0, 0x00FF00);
        imagejpeg($image, $incoming);
        file_put_contents($incoming, 'REPLACEMENT-PAYLOAD-CANARY', FILE_APPEND);
        $parameters = $this->replacementParameters($before);
        self::assertSame(202, $this->upload($client, $incoming, 'incoming.jpg', parameters: $parameters)->getStatusCode());
        self::assertSame(200, $client->request('GET', $oldUrl)->getStatusCode());
        self::assertSame($oldBytes, $client->getKernelBrowser()->getInternalResponse()->getContent());
        $this->finishReplacement($asset->id);
        $ready = $client->request('GET', '/api/admin/media/' . $asset->id)->toArray();
        self::assertSame('succeeded', $ready['regeneration']['status']);
        self::assertSame([12, 6, 'image/jpeg'], [$ready['width'], $ready['height'], $ready['mime']]);
        self::assertSame($before['filename'], $ready['filename']);
        self::assertNotSame($oldUrl, $ready['publicUrl']);
        self::assertTrue($ready['releaseCurrent']);
        self::assertSame(200, $client->request('GET', $ready['publicUrl'])->getStatusCode());
        self::assertStringNotContainsString('REPLACEMENT-PAYLOAD-CANARY', $client->getKernelBrowser()->getInternalResponse()->getContent());
        self::assertSame(200, $client->request('GET', $oldUrl)->getStatusCode());
        self::assertSame($oldBytes, $client->getKernelBrowser()->getInternalResponse()->getContent());
        self::assertSame(200, $client->request('GET', $ready['originalUrl'])->getStatusCode());
        self::assertSame(file_get_contents($incoming), $client->getKernelBrowser()->getInternalResponse()->getContent());
        $asset = $this->entities()->find(MediaAsset::class, $item['id']);
        self::assertNotNull($asset);
        $this->entities()->refresh($asset);
        $asset->decideRelease(null, ['approval' => 'test-revoke']);
        $this->entities()->flush();

        foreach ([$oldUrl, $ready['publicUrl']] as $url) {
            self::assertSame(404, $client->request('GET', $url)->getStatusCode());
        }
    }

    /**
     * New bytes of a public image need a description like a first release (#2598). Clearing the alt text alone keeps
     * the release, and so does a replacement with the same bytes.
     */
    public function testNewBytesOfAPublicImageWithoutAltTextAreRefusedAndThePreviousReleaseStaysPublic(): void
    {
        $client = $this->client();
        self::signInAs($client, self::staff('replace-undescribed@example.org'));
        $item = $this->readyUpload($client);
        $asset = $this->entities()->find(MediaAsset::class, $item['id']);
        self::assertNotNull($asset);
        $asset->alt = ['en' => 'A picture'];
        $asset->decideRelease(new VerifiedMediaFiles($this->storage)->variants($asset->id, $asset->hash, $asset->variants), ['approval' => 'test']);
        $this->entities()->flush();
        $admin = self::getContainer()->get(MediaAdmin::class);
        $admin->change($item['id'], ['version' => $asset->version, 'alt' => (object) ['en' => '']]);
        $item = $client->request('GET', '/api/admin/media/' . $item['id'])->toArray();
        self::assertSame(['public', []], [$item['releaseState'], array_filter($item['alt'], static fn (string $text): bool => '' !== $text)]);
        self::assertSame(200, $client->request('GET', $item['publicUrl'])->getStatusCode(), 'Clearing the alt text takes nothing back.');

        self::assertSame(202, $this->upload($client, parameters: $this->replacementParameters($item))->getStatusCode());
        $this->finishReplacement($item['id']);
        $item = $client->request('GET', '/api/admin/media/' . $item['id'])->toArray();
        self::assertSame(['succeeded', true], [$item['regeneration']['status'], $item['releaseCurrent']], 'The same bytes keep their release.');

        $incoming = $this->storage . '/other.png';
        $image = imagecreatetruecolor(12, 6);
        self::assertNotFalse($image);
        imagefill($image, 0, 0, 0x00FF00);
        imagepng($image, $incoming);
        self::assertSame(202, $this->upload($client, $incoming, 'other.png', parameters: $this->replacementParameters($item))->getStatusCode());
        $this->finishReplacement($item['id']);
        $refused = $client->request('GET', '/api/admin/media/' . $item['id'])->toArray();
        self::assertSame(['failed', 'alt_missing', 1], [$refused['regeneration']['status'], $refused['regeneration']['error'], $refused['regeneration']['attempts']]);
        self::assertSame([$item['publicUrl'], $item['variants'], $item['width'], 'ready', 'public', true], [$refused['publicUrl'], $refused['variants'], $refused['width'], $refused['status'], $refused['releaseState'], $refused['releaseCurrent']]);
        self::assertSame(200, $client->request('GET', $item['publicUrl'])->getStatusCode());
        self::assertCount(1, (array) glob($this->storage . '/public/' . $item['id'] . '/*'), 'Nothing of the new file is written where the public finds files.');

        $admin->change($item['id'], ['version' => $refused['version'], 'alt' => (object) ['en' => 'A green picture']]);
        $described = $client->request('GET', '/api/admin/media/' . $item['id'])->toArray();
        self::assertNotNull($this->regenerator);
        $this->regenerator->request($item['id'], ['version' => $described['version']]);
        $this->finishReplacement($item['id']);
        $done = $client->request('GET', '/api/admin/media/' . $item['id'])->toArray();
        self::assertSame(['succeeded', 12, true], [$done['regeneration']['status'], $done['width'], $done['releaseCurrent']]);
        self::assertNotSame($item['publicUrl'], $done['publicUrl']);
        self::assertSame(200, $client->request('GET', $done['publicUrl'])->getStatusCode());
    }

    public function testInvalidReplacementLeavesPublicContentAndMetadataAvailable(): void
    {
        $client = $this->client();
        self::signInAs($client, self::staff('replace-invalid@example.org'));
        $item = $this->readyUpload($client);
        $asset = $this->entities()->find(MediaAsset::class, $item['id']);
        self::assertNotNull($asset);
        $asset->alt = ['en' => 'A picture'];
        $asset->decideRelease(new VerifiedMediaFiles($this->storage)->variants($asset->id, $asset->hash, $asset->variants), ['approval' => 'test']);
        $this->entities()->flush();
        $before = $asset->toItem();
        $invalid = $this->storage . '/invalid.png';
        file_put_contents($invalid, 'not an image');
        self::assertSame(415, $this->upload($client, $invalid, parameters: $this->replacementParameters($before))->getStatusCode());
        self::assertSame($before, $asset->toItem());
        $truncated = $this->storage . '/truncated.png';
        file_put_contents($truncated, substr((string) file_get_contents($this->fixture()), 0, 33));
        self::assertSame(202, $this->upload($client, $truncated, parameters: $this->replacementParameters($before))->getStatusCode());

        for ($attempt = 0; $attempt < 3; ++$attempt) {
            $this->finishReplacement($asset->id);
        }
        $failed = $client->request('GET', '/api/admin/media/' . $asset->id)->toArray();
        self::assertSame('failed', $failed['regeneration']['status']);
        self::assertSame($before['variants'], $failed['variants']);
        self::assertSame($before['publicUrl'], $failed['publicUrl']);
        self::assertIsString($before['publicUrl']);
        self::assertIsString($before['originalUrl']);
        self::assertSame(200, $client->request('GET', $before['publicUrl'])->getStatusCode());
        self::assertSame(200, $client->request('GET', $before['originalUrl'])->getStatusCode());
        self::assertSame(file_get_contents($this->fixture()), $client->getKernelBrowser()->getInternalResponse()->getContent());
    }

    public function testAnUploadDuringABackupIsRefusedSoonWithAReasonAndTheNextOneSucceeds(): void
    {
        $client = $this->client(request: true);
        self::signInAs($client, self::staff('upload-backup@example.org', profiles: [Profile::Editorial]));
        $project = dirname(__DIR__, 3);
        $backup = proc_open([PHP_BINARY, $project . '/bin/media-lock.php', $project, $this->storage], [['pipe', 'r'], ['pipe', 'w'], ['pipe', 'w']], $pipes);
        self::assertIsResource($backup);
        self::assertSame("locked\n", fgets($pipes[1]));
        $temporary = $this->storage . '/multipart-upload';
        copy($this->fixture(), $temporary);
        $response = $this->upload($client, $temporary);
        self::assertSame(503, $response->getStatusCode());
        self::assertSame(['60'], $response->getHeaders(false)['retry-after']);
        self::assertSame('storage_busy', $response->toArray(false)['code']);
        self::assertSame(0, $this->entities()->getRepository(MediaAsset::class)->count([]));

        fwrite($pipes[0], "release\n");
        array_map(fclose(...), $pipes);
        proc_close($backup);
        copy($this->fixture(), $temporary);
        self::assertSame(202, $this->upload($client, $temporary)->getStatusCode());
    }

    private function replacePreservingMetadata(): void
    {
        $client = $this->client();
        self::signInAs($client, self::staff('replace-canary@example.org'));
        $item = $this->readyUpload($client);
        $asset = $this->entities()->find(MediaAsset::class, $item['id']);
        self::assertNotNull($asset);
        $asset->key = 'replacement-key';
        $asset->alt = ['en' => 'Original alternative', 'de' => 'Original description'];
        $asset->title = ['fr' => 'Original title'];
        $asset->caption = ['pl' => 'Original caption'];
        $folder = new \App\Core\Media\Domain\MediaFolder(Uuid::v7()->toRfc4122(), null, 'Original folder', new \DateTimeImmutable());
        $this->entities()->persist($folder);
        $asset->folder = $folder;

        foreach (['post', 'page'] as $kind) {
            $content = new \App\Core\Blog\Domain\Post(Uuid::v7()->toRfc4122(), [], teaserMediaId: $asset->id, kind: $kind);
            $this->entities()->persist($content);
        }
        $blockContent = new \App\Core\Blog\Domain\Post(Uuid::v7()->toRfc4122(), []);
        $this->entities()->persist($blockContent);
        $this->entities()->flush();
        $connection = $this->entities()->getConnection();
        $blockId = Uuid::v7()->toRfc4122();
        $connection->insert('content_block', ['block_id' => $blockId, 'content_id' => $blockContent->id, 'position' => 0, 'type' => 'image', 'type_version' => 1, 'shared' => json_encode(['image' => $asset->id], JSON_THROW_ON_ERROR), 'omitted_in' => '[]'], ['position' => \Doctrine\DBAL\ParameterType::INTEGER, 'type_version' => \Doctrine\DBAL\ParameterType::INTEGER]);
        $usages = $client->request('GET', '/api/admin/media/' . $asset->id . '/usages')->toArray();
        self::assertCount(3, $usages['items']);
        $before = $asset->toItem();
        $parameters = $this->replacementParameters($item);
        $response = $this->upload($client, name: 'incoming-canary.png', parameters: $parameters + ['folderId' => Uuid::v7()->toRfc4122()]);
        self::assertSame(202, $response->getStatusCode());
        $queued = $response->toArray();
        self::assertSame($asset->id, $queued['id']);
        self::assertSame($before['version'] + 1, $queued['version']);
        self::assertSame('queued', $queued['regeneration']['status']);
        $logs = self::getContainer()->get('monolog.handler.main');
        self::assertInstanceOf(TestHandler::class, $logs);
        $events = array_values(array_filter($logs->getRecords(), static fn (\Monolog\LogRecord $record): bool => 'media_replace' === ($record->context['event'] ?? null)));
        self::assertCount(1, $events);
        self::assertSame(['event' => 'media_replace', 'type' => 'image', 'bytes' => filesize($this->fixture()), 'result' => 'processing'], $events[0]->context);
        self::assertSame($queued['version'], $this->upload($client, parameters: $parameters)->toArray()['version']);
        self::assertSame(2, $this->queue()->getMessageCount());
        $this->finishReplacement($asset->id);
        $ready = $client->request('GET', '/api/admin/media/' . $asset->id)->toArray();
        self::assertSame('succeeded', $ready['regeneration']['status']);
        self::assertSame($queued['version'] + 1, $ready['version']);

        foreach (['id', 'alt', 'title', 'caption', 'filename', 'uploadedAt', 'folderId', 'key'] as $field) {
            self::assertSame($before[$field], $ready[$field], $field);
        }
        self::assertSame(1, $this->entities()->getRepository(MediaAsset::class)->count([]));
        self::assertSame($usages, $client->request('GET', '/api/admin/media/' . $asset->id . '/usages')->toArray());
        self::assertSame($ready['version'], $this->upload($client, parameters: $parameters)->toArray()['version']);
        $records = StorageRecords::at($this->entities(), $this->storage);
        self::assertSame([], $records->check(false, true));
    }

    /** @return array<string, mixed> */
    private function readyUpload(Client $client): array
    {
        $item = $this->upload($client)->toArray();
        self::assertNotNull($this->pipeline);
        ($this->pipeline)(new ProcessMedia($item['id']));

        return $client->request('GET', '/api/admin/media/' . $item['id'])->toArray();
    }

    /** @param array<string, mixed> $item
     * @return array<string, string> */
    private function replacementParameters(array $item): array
    {
        return ['duplicateAction' => 'replace', 'replaceId' => $item['id'], 'version' => (string) $item['version'], 'operationId' => Uuid::v7()->toRfc4122()];
    }

    private function finishReplacement(string $id): void
    {
        $asset = $this->entities()->find(MediaAsset::class, $id);
        self::assertNotNull($asset);
        $this->entities()->refresh($asset);
        self::assertNotNull($this->regenerator);
        self::assertNotNull($asset->regeneration);
        ($this->regenerator)(new \App\Core\Media\Application\RegenerateImage($id, $asset->regeneration['generation']));
    }

    private function client(int $quota = 2147483648, int $reserve = ImageLimits::RESERVE, ?\Symfony\Component\Security\Core\Authorization\AuthorizationCheckerInterface $authorization = null, bool $request = false, ?Clock $clock = null): Client
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $client->getKernelBrowser()->disableReboot();
        self::getContainer()->get(SettingsSeeder::class)->seed();
        $this->storage = self::getContainer()->getParameter('kernel.project_dir') . '/var/upload-api-test-' . bin2hex(random_bytes(8));
        new Filesystem()->mkdir([$this->storage . '/private', $this->storage . '/public']);
        $bus = self::getContainer()->get('media.bus');
        self::assertInstanceOf(MessageBusInterface::class, $bus);
        $writeLock = new MediaWriteLock($this->storage, request: $request, backupWait: 0.1);
        $this->pipeline = new MediaPipeline($this->entities(), $bus, new GdConversion(), $writeLock, $this->storage, self::getContainer()->get(SiteBrandReader::class), self::getContainer()->get(Clock::class), StorageRecords::at($this->entities(), $this->storage), self::getContainer()->get(Transaction::class), new NullLogger(), $reserve);
        $this->regenerator = new MediaRegenerator($this->entities(), $bus, new GdConversion(), $writeLock, new VerifiedMediaFiles($this->storage), $this->storage, $clock ?? self::getContainer()->get(Clock::class), $reserve, StorageRecords::at($this->entities(), $this->storage));
        $storage = self::getContainer()->get(DbalLimiterStorage::class);
        $logger = self::getContainer()->get('monolog.logger.security');
        self::assertInstanceOf(LoggerInterface::class, $logger);
        $locks = self::getContainer()->get('app.limiter_lock_factory');
        self::assertInstanceOf(LockFactory::class, $locks);
        $factory = new RateLimiterFactory(['id' => 'media_upload_test', 'policy' => 'fixed_window', 'limit' => $quota, 'interval' => '1 hour'], $storage, $locks);
        self::getContainer()->set(\App\Core\Media\Application\MediaDelivery::class, new DoctrineMediaDelivery($this->entities(), new VerifiedMediaFiles($this->storage)));
        self::getContainer()->set(MediaAdmin::class, new DoctrineMediaAdmin($this->entities(), new MediaWriteLock($this->storage), [self::getContainer()->get(\App\Core\Blog\Infrastructure\BlogMediaUsages::class)], $this->storage, new NullLogger(), StorageRecords::at($this->entities(), $this->storage), \App\Tests\Support\MediaNames::plain()));
        self::getContainer()->set(MediaUploads::class, new UploadImages($this->pipeline, new DocumentImport($this->entities(), $writeLock, $this->storage, self::getContainer()->get(SiteBrandReader::class), self::getContainer()->get(Clock::class), StorageRecords::at($this->entities(), $this->storage), $logger, $reserve), $this->entities(), $factory, $logger, $writeLock, $authorization ?? self::getContainer()->get(\Symfony\Component\Security\Core\Authorization\AuthorizationCheckerInterface::class), $this->regenerator, self::getContainer()->get(Transaction::class)));

        return $client;
    }

    /** @param array<string, string> $headers
     * @param array<string, string> $parameters */
    private function upload(Client $client, ?string $path = null, string $name = 'filename-canary.png', array $headers = [], array $parameters = []): ResponseInterface
    {
        return $client->request('POST', '/api/admin/media', ['headers' => $headers + self::HEADERS, 'extra' => ['parameters' => $parameters, 'files' => ['file' => new UploadedFile($path ?? $this->fixture(), $name, 'application/x-canary', test: true)]]]);
    }

    private function fixture(): string
    {
        return dirname(__DIR__, 2) . '/Fixtures/media/polyglot.png';
    }

    private function entities(): EntityManagerInterface
    {
        return self::getContainer()->get(EntityManagerInterface::class);
    }

    private function queue(): DoctrineTransport
    {
        $queue = self::getContainer()->get('messenger.transport.media');
        self::assertInstanceOf(DoctrineTransport::class, $queue);

        return $queue;
    }

    private function assertNoUpload(): void
    {
        self::assertSame(0, $this->entities()->getRepository(MediaAsset::class)->count([]));
        self::assertSame(0, $this->queue()->getMessageCount());
        self::assertSame([], glob($this->storage . '/private/*'));
        self::assertSame([], glob($this->storage . '/public/*'));
    }
}
