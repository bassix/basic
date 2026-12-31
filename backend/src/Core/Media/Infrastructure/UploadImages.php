<?php

declare(strict_types=1);

namespace App\Core\Media\Infrastructure;

use App\Core\Media\Application\DiskReserveReached;
use App\Core\Media\Application\DocumentCheck;
use App\Core\Media\Application\DocumentTooLarge;
use App\Core\Media\Application\ImageLimitExceeded;
use App\Core\Media\Application\ImageLimits;
use App\Core\Media\Application\ImportDocument;
use App\Core\Media\Application\ImportImage;
use App\Core\Media\Application\MediaDuplicate;
use App\Core\Media\Application\MediaReplacement;
use App\Core\Media\Application\MediaStorageBusy;
use App\Core\Media\Application\MediaUploads;
use App\Core\Media\Application\MediaWriteLock;
use App\Core\Media\Domain\MediaAsset;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\Transaction;
use Doctrine\DBAL\ParameterType;
use Doctrine\DBAL\Types\Type;
use Doctrine\DBAL\Types\Types;
use Doctrine\ORM\EntityManagerInterface;
use Psr\Log\LoggerInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\HttpKernel\Exception\HttpException;
use Symfony\Component\HttpKernel\Exception\HttpExceptionInterface;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\RateLimiter\RateLimiterFactory;
use Symfony\Component\Security\Core\Authorization\AuthorizationCheckerInterface;
use Symfony\Component\Uid\Uuid;

/** The HTTP upload of the media library: an image goes to the conversion pipeline, an allowlisted document is stored unchanged. */
final readonly class UploadImages implements MediaUploads
{
    public function __construct(
        private ImportImage $images,
        private ImportDocument $documents,
        private EntityManagerInterface $entities,
        #[Autowire(service: 'limiter.media_upload')]
        private RateLimiterFactory $quota,
        private LoggerInterface $securityLogger,
        private MediaWriteLock $writeLock,
        private AuthorizationCheckerInterface $authorization,
        private MediaReplacement $replacement,
        private Transaction $transaction,
    ) {
    }

    public function upload(string $path, string $extension, string $user, ?string $filename = null, ?string $folderId = null, ?string $duplicateAction = null, ?string $operationId = null, ?string $replaceId = null, ?int $version = null): array
    {
        if ((null !== $duplicateAction && !\in_array($duplicateAction, ['detect', 'keep_both', 'replace'], true)) || (null !== $operationId && !Uuid::isValid($operationId)) || (in_array($duplicateAction, ['keep_both', 'replace'], true) && null === $operationId) || ('replace' === $duplicateAction && (null === $replaceId || !Uuid::isValid($replaceId) || null === $version || $version < 1)) || ('replace' !== $duplicateAction && (null !== $replaceId || null !== $version))) {
            throw new HttpException(422);
        }

        try {
            return $this->writeLock->run(fn (): array => $this->uploadLocked($path, $extension, $user, $filename, $folderId, $duplicateAction, $operationId, $replaceId, $version));
        } catch (Rejected|HttpExceptionInterface|MediaDuplicate|MediaStorageBusy $error) {
            throw $error;
        } catch (\Throwable $error) {
            MediaImportFailure::logOnce($this->securityLogger, $error);
            $transient = MediaImportFailure::transient($error);

            throw new HttpException($transient ? 503 : 500, previous: $error, headers: $transient ? ['Retry-After' => '1'] : []);
        }
    }

    public function item(string $id): array
    {
        $asset = Uuid::isValid($id) ? $this->entities->find(MediaAsset::class, $id) : null;

        return $asset instanceof MediaAsset ? $asset->toItem() : throw new NotFoundHttpException();
    }

    /** @return array<string, mixed> */
    private function uploadLocked(string $path, string $extension, string $user, ?string $filename, ?string $folderId, ?string $duplicateAction, ?string $operationId, ?string $replaceId, ?int $version): array
    {
        if ('replace' === $duplicateAction && !$this->authorization->isGranted('media.update', $replaceId)) {
            throw new HttpException(403);
        }

        // Resolve the destination before quota, content inspection or import. The pipeline rechecks under its lock.
        if ('replace' !== $duplicateAction) {
            new FolderLookup($this->entities)->get($folderId);
        }
        $bytes = filesize($path);
        $result = 'rejected';
        // The claimed extension only chooses the path; the content check of that path confirms or refuses it.
        $document = DocumentCheck::claims($extension);

        try {
            if (false === $bytes || $bytes < 1 || $bytes > ($document ? DocumentCheck::BYTES : ImageLimits::BYTES)) {
                throw new HttpException(413);
            }

            if ($document) {
                DocumentCheck::inspect($path, $extension);
            } else {
                GdConversion::check($path, $extension);
            }
            $hash = hash_file('sha256', $path);

            if (false === $hash) {
                throw new HttpException(422);
            }
            $operation = null === $operationId ? null : hash('sha256', $user . ':' . $operationId);

            if (null !== $operation) {
                $previous = $this->entities->getRepository(MediaAsset::class)->findOneBy(['uploadOperation' => $operation]);

                if (null !== $previous) {
                    if (!$this->authorization->isGranted('media.read', $previous->id)) {
                        throw new HttpException(403);
                    }

                    if ('replace' === $duplicateAction ? ($previous->id !== $replaceId || ($previous->regeneration['replacement']['hash'] ?? $previous->hash) !== $hash) : ($previous->hash !== $hash || $previous->folder?->id !== $folderId)) {
                        throw new HttpException(409);
                    }

                    if ($previous->trashed) {
                        if ('detect' !== $duplicateAction) {
                            throw new Rejected(Rejection::StateConflict);
                        }

                        throw new MediaDuplicate(['id' => $previous->id, 'filename' => $previous->filename, 'version' => $previous->version, 'trashed' => true, 'canReplace' => false]);
                    }
                    $result = $previous->status;

                    return $previous->toItem();
                }
            }

            try {
                $limit = $this->quota->create(hash('sha256', $user))->consume($bytes);
            } catch (\Throwable) {
                throw new Rejected(Rejection::StoreUnavailable);
            }

            if (!$limit->isAccepted()) {
                throw new Rejected(Rejection::RateLimited, max(1, $limit->getRetryAfter()->getTimestamp() - time()));
            }

            if ('replace' === $duplicateAction) {
                if (in_array(null, [$replaceId, $version, $operation], true)) {
                    throw new HttpException(422);
                }
                $target = $this->entities->find(MediaAsset::class, $replaceId);

                if (null !== $target) {
                    $this->entities->refresh($target);

                    if ($target->trashed) {
                        throw new HttpException(409);
                    }
                }
                $item = $this->replacement->replace($replaceId, $version, $path, $extension, $operation);
                $result = $document ? 'ready' : 'processing';

                return $item;
            }

            if ('keep_both' === $duplicateAction && $this->entities->getRepository(MediaAsset::class)->count(['hash' => $hash, 'trashed' => true]) > 0) {
                throw new Rejected(Rejection::StateConflict);
            }

            if ('detect' === $duplicateAction) {
                $matches = $this->entities->getConnection()->executeQuery('SELECT id, filename, version, trashed FROM media_asset WHERE hash = ? ORDER BY CASE WHEN uploaded_at IS NULL THEN 0 ELSE 1 END ASC, uploaded_at ASC, id ASC', [$hash], [ParameterType::STRING]);

                while (false !== ($match = $matches->fetchAssociative())) {
                    $id = (string) $match['id'];

                    $trashed = true === Type::getType(Types::BOOLEAN)->convertToPHPValue($match['trashed'], $this->entities->getConnection()->getDatabasePlatform());

                    if ($this->authorization->isGranted('media.read', $id)) {
                        throw new MediaDuplicate(['id' => $id, 'filename' => null === $match['filename'] ? null : (string) $match['filename'], 'version' => (int) $match['version'], 'trashed' => $trashed, 'canReplace' => !$trashed && !$document && $this->authorization->isGranted('media.update', $id)]);
                    }
                }
            }
            // Acquire SQLite's database write lease before the pipeline reads metadata. The media lock does not
            // serialize Messenger, staff sessions or other areas writing to the same SQLite database.
            $id = $this->transaction->runWriting(function () use ($document, $path, $extension, $filename, $folderId, $operation): string {
                $id = $document ? $this->documents->import($path, $extension, $filename, $folderId) : $this->images->import($path, $extension, $filename, $folderId);
                $asset = $this->entities->find(MediaAsset::class, $id) ?? throw new \LogicException('Imported media missing.');
                $asset->uploadOperation = $operation;
                $this->entities->flush();

                return $id;
            });
            $result = $document ? 'ready' : 'processing';

            return $this->item($id);
        } catch (DiskReserveReached) {
            $result = 'failed';

            throw new HttpException(507);
        } catch (DocumentTooLarge) {
            throw new HttpException(413);
        } catch (ImageLimitExceeded) {
            throw new HttpException(422);
        } catch (\DomainException) {
            throw new HttpException(415);
        } catch (Rejected|HttpExceptionInterface|MediaDuplicate $error) {
            // Policy refusals remain rejected; an unavailable dependency is a server failure.
            if (($error instanceof Rejected && $error->reason->status() >= 500) || ($error instanceof HttpExceptionInterface && $error->getStatusCode() >= 500)) {
                $result = 'failed';
            }

            throw $error;
        } catch (\Throwable $error) {
            $result = 'failed';

            throw $error;
        } finally {
            $this->securityLogger->info('Media upload.', ['event' => 'replace' === $duplicateAction ? 'media_replace' : 'media_upload', 'type' => $document ? 'document' : 'image', 'bytes' => false === $bytes ? 0 : $bytes, 'result' => $result]);
        }
    }
}
