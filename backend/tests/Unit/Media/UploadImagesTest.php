<?php

declare(strict_types=1);

namespace App\Tests\Unit\Media;

use App\Core\Media\Application\DocumentRejected;
use App\Core\Media\Application\ImportDocument;
use App\Core\Media\Application\ImportImage;
use App\Core\Media\Application\MediaDuplicate;
use App\Core\Media\Application\MediaReplacement;
use App\Core\Media\Application\MediaWriteLock;
use App\Core\Media\Domain\MediaAsset;
use App\Core\Media\Infrastructure\DocumentImport;
use App\Core\Media\Infrastructure\GdConversion;
use App\Core\Media\Infrastructure\MediaPipeline;
use App\Core\Media\Infrastructure\UploadImages;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\Transaction;
use App\Core\Shared\Presentation\Api\ProblemJsonListener;
use App\Core\Site\Application\SiteBrand;
use App\Core\Site\Application\SiteBrandReader;
use App\Tests\Support\FixedClock;
use App\Tests\Support\StorageRecords;
use Doctrine\DBAL\Driver\PDO\Exception as DriverException;
use Doctrine\DBAL\Exception\DeadlockException;
use Doctrine\DBAL\Exception\DriverException as DatabaseFailure;
use Doctrine\DBAL\Exception\LockWaitTimeoutException;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Psr\Log\LoggerInterface;
use Psr\Log\NullLogger;
use Symfony\Component\Filesystem\Filesystem;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Event\ExceptionEvent;
use Symfony\Component\HttpKernel\Exception\HttpException;
use Symfony\Component\HttpKernel\HttpKernelInterface;
use Symfony\Component\Messenger\Envelope;
use Symfony\Component\Messenger\Exception\TransportException;
use Symfony\Component\Messenger\MessageBusInterface;
use Symfony\Component\RateLimiter\RateLimiterFactory;
use Symfony\Component\RateLimiter\Storage\InMemoryStorage;
use Symfony\Component\RateLimiter\Storage\StorageInterface;
use Symfony\Component\Security\Core\Authorization\AuthorizationCheckerInterface;

#[Group('critical')]
final class UploadImagesTest extends TestCase
{
    /** @return iterable<string, array{\Throwable, int, string, string, bool}> */
    public static function importFailures(): iterable
    {
        foreach (['pipeline', 'begin', 'commit'] as $stage) {
            yield $stage . ' unexpected transaction failure' => [new \RuntimeException('private@example.invalid /outside/storage/canary.png'), 500, '[redacted]', $stage, false];

            yield $stage . ' SQLite busy' => [new LockWaitTimeoutException(DriverException::new(new \PDOException('database is locked; private@example.invalid /outside/storage/canary.png')), null), 503, 'database is locked', $stage, false];

            yield $stage . ' wrapped deadlock' => [new \RuntimeException('private@example.invalid', previous: new DeadlockException(DriverException::new(new \PDOException('deadlock')), null)), 503, '[redacted]', $stage, false];
        }

        // The conversion is queued inside the upload transaction. On MariaDB a deadlock at that insert leaves no
        // deadlock in the chain: the transport's rollback to its savepoint fails, and that is all that arrives (#3082).
        $lost = new TransportException('An exception occurred while executing a query: SQLSTATE[42000]: Syntax error or access violation: 1305 SAVEPOINT DOCTRINE_2 does not exist', 0, new DatabaseFailure(DriverException::new(new \PDOException('SQLSTATE[42000]: Syntax error or access violation: 1305 SAVEPOINT DOCTRINE_2 does not exist; private@example.invalid /outside/storage/canary.png', 1305)), null));

        yield 'queue deadlock that left only the failed rollback' => [$lost, 503, 'savepoint', 'queue', false];

        yield 'queue failure that is no contention' => [new TransportException('The queue cannot be reached; private@example.invalid /outside/storage/canary.png'), 500, '[redacted]', 'queue', false];

        yield 'document storage failure' => [new \RuntimeException('private@example.invalid /outside/storage/canary.pdf'), 500, '[redacted]', 'pipeline', true];

        yield 'document SQLite busy' => [new LockWaitTimeoutException(DriverException::new(new \PDOException('database is locked; private@example.invalid')), null), 503, 'database is locked', 'pipeline', true];

        yield 'document directory creation failure' => [new \RuntimeException('Blocked directory.'), 500, '[redacted]', 'mkdir', true];

        yield 'document rejection during import' => [new DocumentRejected('Rejected copy.'), 415, '[redacted]', 'pipeline', true];
    }

    #[DataProvider('importFailures')]
    public function testUploadFailureLogsOnceAndDistinguishesRejections(\Throwable $failure, int $status, string $diagnostic, string $stage, bool $document): void
    {
        $storage = dirname(__DIR__, 3) . '/var/import-failure-' . bin2hex(random_bytes(8));
        $files = new Filesystem();
        $files->mkdir($storage . '/private');
        $path = $document ? $storage . '/upload.pdf' : dirname(__DIR__, 2) . '/Fixtures/media/polyglot.png';
        $extension = $document ? 'pdf' : 'png';

        if ($document) {
            file_put_contents($path, DocumentCheckTest::pdf());
        }

        if ('mkdir' === $stage) {
            $files->remove($storage . '/private');
            file_put_contents($storage . '/private', 'blocked directory');
        }
        $entities = self::createStub(EntityManagerInterface::class);
        $asset = null;
        $entities->method('persist')->willReturnCallback(static function (MediaAsset $imported) use (&$asset): void {
            $asset = $imported;
        });
        $entities->method('find')->willReturnCallback(static function () use (&$asset): ?MediaAsset {
            return $asset;
        });
        $transaction = self::createMock(Transaction::class);
        $transaction->expects($document || 'begin' === $stage ? self::never() : self::once())->method('runWriting')->willReturnCallback(static function (callable $work) use ($storage, $failure, $stage): mixed {
            if ('commit' === $stage || 'queue' === $stage) {
                return $work();
            }
            $originals = glob($storage . '/private/*/original.png');
            self::assertIsArray($originals);
            self::assertCount(1, $originals);

            throw $failure;
        });

        if ($document) {
            $entities->method('wrapInTransaction')->willReturnCallback(static function () use ($storage, $failure): never {
                $originals = glob($storage . '/private/*/original.pdf');
                self::assertIsArray($originals);
                self::assertCount(1, $originals);

                throw $failure;
            });
        }
        $logger = self::createMock(LoggerInterface::class);
        $logger->expects(415 === $status ? self::never() : self::once())->method('error')->with('Media import failed.', self::callback(static function (array $context) use ($failure, $diagnostic): bool {
            self::assertSame('media_import_failed', $context['event']);
            self::assertSame(['class' => $failure::class, 'diagnostic' => $diagnostic], $context['causes'][0]);

            if ('[redacted]' === $diagnostic && $failure->getPrevious() instanceof \Throwable) {
                self::assertContains(DeadlockException::class, array_column($context['causes'], 'class'));
                self::assertContains('deadlock', array_column($context['causes'], 'diagnostic'));
            }
            self::assertStringNotContainsString('private@example.invalid', json_encode($context, JSON_THROW_ON_ERROR));
            self::assertStringNotContainsString('/outside/storage', json_encode($context, JSON_THROW_ON_ERROR));

            return true;
        }));
        // A storage folder that is no folder is refused with the lock, before the upload itself begins.
        $logger->expects('mkdir' === $stage ? self::never() : self::once())->method('info')->with('Media upload.', ['event' => 'media_upload', 'type' => $document ? 'document' : 'image', 'bytes' => filesize($path), 'result' => 415 === $status ? 'rejected' : 'failed']);
        $site = self::createStub(SiteBrandReader::class);
        $site->method('__invoke')->willReturn(new SiteBrand('Test', 'en', ['en'], null, null, null));
        $lock = new MediaWriteLock($storage);
        $bus = self::createStub(MessageBusInterface::class);
        $sent = 0;
        $bus->method('dispatch')->willReturnCallback(static function (object $message) use ($stage, $failure, &$sent): Envelope {
            ++$sent;

            return 'queue' === $stage ? throw $failure : new Envelope($message);
        });
        $pipeline = new MediaPipeline($entities, $bus, new GdConversion(), $lock, $storage, $site, new FixedClock(), StorageRecords::at($entities, $storage), $transaction, $logger, 0);
        $outer = self::createMock(Transaction::class);
        $outer->expects('mkdir' === $stage ? self::never() : self::once())->method('runWriting')->willReturnCallback(static function (callable $work) use ($stage, $failure): never {
            if ('begin' !== $stage) {
                $work();
            }

            throw $failure;
        });
        $documents = new DocumentImport($entities, $lock, $storage, $site, new FixedClock(), StorageRecords::at($entities, $storage), $logger, 0);
        $uploads = new UploadImages($pipeline, $documents, $entities, new RateLimiterFactory(['id' => 'import_failure', 'policy' => 'fixed_window', 'limit' => 2147483648, 'interval' => '1 hour'], new InMemoryStorage()), $logger, $lock, self::createStub(AuthorizationCheckerInterface::class), self::createStub(MediaReplacement::class), $outer);

        try {
            $uploads->upload($path, $extension, 'account-canary');
            self::fail('A transaction failure was accepted.');
        } catch (HttpException $error) {
            self::assertSame($status, $error->getStatusCode());
            self::assertSame('queue' === $stage ? 1 : $sent, $sent, 'The failure of this stage comes from the insert into the queue.');
            self::assertSame(503 === $status ? ['Retry-After' => '1'] : [], $error->getHeaders());
            self::assertSame('', $error->getMessage());

            if (415 !== $status) {
                if ('mkdir' === $stage) {
                    self::assertInstanceOf($failure::class, $error->getPrevious());
                } else {
                    self::assertSame($failure, $error->getPrevious());
                }
            }

            if ('commit' === $stage) {
                $originals = glob($storage . '/private/*/original.png');
                self::assertIsArray($originals);
                self::assertCount(1, $originals);
            } else {
                self::assertSame([], glob($storage . '/private/*'));
            }

            if (415 === $status) {
                return;
            }
            $event = new ExceptionEvent(self::createStub(HttpKernelInterface::class), Request::create('/api/admin/media', 'POST'), HttpKernelInterface::MAIN_REQUEST, $error);
            new ProblemJsonListener()($event);
            $response = $event->getResponse();
            self::assertNotNull($response);
            self::assertSame($status, $response->getStatusCode());
            self::assertSame(503 === $status ? '1' : null, $response->headers->get('Retry-After'));
            self::assertSame([
                'type'   => 'about:blank',
                'title'  => 503 === $status ? 'Service Unavailable' : 'Internal Server Error',
                'status' => $status,
                'detail' => 'An internal error occurred. Please try again later.',
            ], json_decode((string) $response->getContent(), true, flags: JSON_THROW_ON_ERROR));
        } finally {
            $files->remove($storage);
        }
    }

    public function testUnavailableQuotaStoreFailsClosedBeforeImport(): void
    {
        $storage = self::createMock(StorageInterface::class);
        $storage->expects(self::once())->method('fetch')->willThrowException(new \RuntimeException('private storage detail'));
        $images = self::createMock(ImportImage::class);
        $images->expects(self::never())->method('import');
        $entities = self::createMock(EntityManagerInterface::class);
        $entities->expects(self::never())->method('find');
        $logger = self::createMock(LoggerInterface::class);
        $logger->expects(self::once())->method('info')->with('Media upload.', ['event' => 'media_upload', 'type' => 'image', 'bytes' => filesize(dirname(__DIR__, 2) . '/Fixtures/media/polyglot.png'), 'result' => 'failed']);
        $uploads = new UploadImages($images, self::createStub(ImportDocument::class), $entities, new RateLimiterFactory(['id' => 'upload_failure', 'policy' => 'fixed_window', 'limit' => 2147483648, 'interval' => '1 hour'], $storage), $logger, new MediaWriteLock(dirname(__DIR__, 3) . '/var'), self::createStub(AuthorizationCheckerInterface::class), self::createStub(MediaReplacement::class), self::createStub(Transaction::class));

        try {
            $uploads->upload(dirname(__DIR__, 2) . '/Fixtures/media/polyglot.png', 'png', 'account-canary');
            self::fail('An unavailable quota store admitted an upload.');
        } catch (Rejected $error) {
            self::assertSame(Rejection::StoreUnavailable, $error->reason);
            self::assertSame(503, $error->reason->status());
            self::assertNull($error->getPrevious());
            self::assertStringNotContainsString('private storage detail', $error->getMessage());
        }
    }

    /** @return iterable<string, array{Rejected|HttpException|MediaDuplicate}> */
    public static function refusals(): iterable
    {
        yield 'forbidden' => [new HttpException(403)];

        yield 'rate limited' => [new Rejected(Rejection::RateLimited, 60)];

        yield 'duplicate' => [new MediaDuplicate(['id' => 'duplicate', 'filename' => null, 'version' => 1, 'trashed' => false, 'canReplace' => false])];
    }

    #[DataProvider('refusals')]
    public function testRefusalsAreAuditedAsRejectedAndRethrownUnchanged(Rejected|HttpException|MediaDuplicate $refusal): void
    {
        $path = dirname(__DIR__, 2) . '/Fixtures/media/polyglot.png';
        $images = self::createMock(ImportImage::class);
        $images->expects(self::once())->method('import')->willThrowException($refusal);
        $transaction = self::createStub(Transaction::class);
        $transaction->method('runWriting')->willReturnCallback(static fn (callable $work): mixed => $work());
        $logger = self::createMock(LoggerInterface::class);
        $logger->expects(self::never())->method('error');
        $logger->expects(self::once())->method('info')->with('Media upload.', ['event' => 'media_upload', 'type' => 'image', 'bytes' => filesize($path), 'result' => 'rejected']);
        $uploads = new UploadImages($images, self::createStub(ImportDocument::class), self::createStub(EntityManagerInterface::class), new RateLimiterFactory(['id' => 'upload_refusal', 'policy' => 'fixed_window', 'limit' => 2147483648, 'interval' => '1 hour'], new InMemoryStorage()), $logger, new MediaWriteLock(dirname(__DIR__, 3) . '/var'), self::createStub(AuthorizationCheckerInterface::class), self::createStub(MediaReplacement::class), $transaction);

        try {
            $uploads->upload($path, 'png', 'account-canary');
            self::fail('A refused upload was admitted.');
        } catch (Rejected|HttpException|MediaDuplicate $error) {
            self::assertSame($refusal, $error);
        }
    }

    public function testARefusedDocumentSpendsNoQuotaAndIsNeverImported(): void
    {
        $storage = self::createMock(StorageInterface::class);
        $storage->expects(self::never())->method('fetch');
        $storage->expects(self::never())->method('save');
        $documents = self::createMock(ImportDocument::class);
        $documents->expects(self::never())->method('import');
        $entities = self::createStub(EntityManagerInterface::class);
        $uploads = new UploadImages(self::createStub(ImportImage::class), $documents, $entities, new RateLimiterFactory(['id' => 'upload_document', 'policy' => 'fixed_window', 'limit' => 2147483648, 'interval' => '1 hour'], $storage), new NullLogger(), new MediaWriteLock(dirname(__DIR__, 3) . '/var'), self::createStub(AuthorizationCheckerInterface::class), self::createStub(MediaReplacement::class), self::createStub(Transaction::class));

        try {
            // A PNG that claims to be a PDF.
            $uploads->upload(dirname(__DIR__, 2) . '/Fixtures/media/polyglot.png', 'pdf', 'account-canary');
            self::fail('A spoofed document was admitted.');
        } catch (HttpException $error) {
            self::assertSame(415, $error->getStatusCode());
        }
    }
}
