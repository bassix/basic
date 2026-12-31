<?php

declare(strict_types=1);

namespace App\Core\Media\Infrastructure;

use App\Core\Media\Application\MediaPublicName;
use App\Core\Media\Application\MediaRelease;
use App\Core\Media\Application\MediaReleaseRules;
use App\Core\Media\Application\MediaWriteLock;
use App\Core\Media\Domain\MediaAsset;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\Transaction;
use App\Core\Shared\Infrastructure\Persistence\Contention;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\Uid\Uuid;

final readonly class DoctrineMediaRelease implements MediaRelease
{
    public function __construct(private EntityManagerInterface $entities, private MediaWriteLock $lock, private VerifiedMediaFiles $files, private Clock $clock, private Transaction $transaction, private MediaRecords $records)
    {
    }

    public function change(string $id, array $input, string $actor): array
    {
        if (!is_int($input['version'] ?? null) || $input['version'] < 1 || !is_bool($input['released'] ?? null) || [] !== array_diff(array_keys($input), ['version', 'released', 'publicName'])) {
            throw new Rejected(Rejection::Validation);
        }
        $name = $input['publicName'] ?? null;

        // The name belongs to a release and is the one its sender was shown; a withdrawal names nothing.
        if (\array_key_exists('publicName', $input) && (!$input['released'] || null !== $code = MediaPublicName::refusal($name))) {
            throw new Rejected(Rejection::Validation, violations: [['field' => 'publicName', 'code' => $code ?? 'unexpected']]);
        }

        try {
            $result = $this->transaction($id, $input['version'], $input['released'], $actor, \is_string($name) ? $name : null);
        } catch (\Throwable $error) {
            if (!Contention::in($error)) {
                throw $error;
            }

            // The failed transaction is rolled back and nothing changed; the same request may be sent again.
            throw new Rejected(Rejection::StoreUnavailable, retryAfter: 1, previous: $error);
        }

        return $result instanceof \Throwable ? throw $result : $result;
    }

    /**
     * A refusal is returned, not thrown, out of the transaction: Doctrine closes the EntityManager on any throwable,
     * and a bulk request must go on with the next file.
     *
     * @return array<string, mixed>|Rejected|NotFoundHttpException
     */
    private function transaction(string $id, int $version, bool $released, string $actor, ?string $name): array|\Throwable
    {
        return $this->lock->run(fn (): array|\Throwable => $this->transaction->runWriting(function () use ($id, $version, $released, $actor, $name): array|\Throwable {
            $asset = Uuid::isValid($id) ? $this->entities->find(MediaAsset::class, $id) : null;

            if (!$asset instanceof MediaAsset) {
                return new NotFoundHttpException();
            }
            $this->entities->refresh($asset);

            if ($asset->version !== $version) {
                return new Rejected(Rejection::VersionConflict);
            }

            if ($asset->trashed) {
                return new Rejected(Rejection::StateConflict);
            }
            $verified = null;
            $staged = $asset->regeneration['staged'] ?? null;

            if ($released) {
                if ('ready' !== $asset->status) {
                    return new Rejected(Rejection::Validation);
                }

                try {
                    $verified = 'document' === $asset->kind ? $this->files->documentVariants($asset->id, $asset->hash) : $this->files->variants($asset->id, $staged['hash'] ?? $asset->hash, $staged['variants'] ?? $asset->variants);
                } catch (NotFoundHttpException) {
                    return new Rejected(Rejection::Validation);
                }
            }

            // No release writes an alt text (#2598): an image without one is refused on this way as on every other.
            if ($released && !MediaReleaseRules::described($asset->kind, $asset->title, $asset->alt)) {
                return new Rejected(Rejection::Validation, violations: [['field' => 'alt', 'code' => 'alt_missing']]);
            }

            if ($released) {
                // No release makes a name up (#2596): a medium without one takes the name the request carries, which
                // is the one its sender was shown. Without it the medium is public under its plain address. A name
                // the medium has stays, so the right to release never renames.
                if (null !== $name && null === $asset->publicName) {
                    $asset->name($name);
                }
            }

            if (null !== $staged) {
                $asset->activateStagedReplacement();
            }

            if ($released || null !== $staged) {
                // The name and active source are recorded facts and the record follows the commit, under the lock.
                $this->records->after($this->lock, $asset->id);
            }
            $asset->decideRelease($verified, MediaReleaseEvidence::forAsset($asset, $verified, $actor, $this->clock));

            return $asset->toItem();
        }));
    }
}
