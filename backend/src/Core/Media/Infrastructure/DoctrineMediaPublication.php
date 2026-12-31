<?php

declare(strict_types=1);

namespace App\Core\Media\Infrastructure;

use App\Core\Media\Application\MediaPublication;
use App\Core\Media\Application\MediaPublicName;
use App\Core\Media\Application\MediaReleaseRules;
use App\Core\Media\Application\MediaWriteLock;
use App\Core\Media\Application\ReleaseMediaNames;
use App\Core\Media\Domain\ImageProfile;
use App\Core\Media\Domain\MediaAddress;
use App\Core\Media\Domain\MediaAsset;
use App\Core\Shared\Application\Clock;
use Doctrine\DBAL\Types\Types;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\Security\Core\Authorization\AuthorizationCheckerInterface;
use Symfony\Component\Uid\Uuid;

final readonly class DoctrineMediaPublication implements MediaPublication
{
    public function __construct(private EntityManagerInterface $entities, private VerifiedMediaFiles $files, private Clock $clock, private AuthorizationCheckerInterface $authorization, private ReleaseName $names, private MediaWriteLock $lock, private MediaRecords $records)
    {
    }

    public function readyImage(string $id): bool
    {
        $row = $this->inventory([$id])[$id] ?? null;

        return null !== $row && 'image' === $row['kind'] && 'ready' === $row['status'];
    }

    public function inspect(string $id): array
    {
        return $this->inspectMany([$id])[$id];
    }

    public function inspectMany(array $ids): array
    {
        $rows = $this->inventory($ids);
        $items = [];
        $locale = [] === $rows ? null : $this->names->locale();

        foreach ($ids as $id) {
            $row = $rows[$id] ?? null;

            if (null === $row || 'image' !== $row['kind']) {
                $items[$id] = ['version' => null, 'state' => 'missing', 'asset' => null];

                continue;
            }
            $item = $this->item($row, $locale);
            $released = 'ready' === $row['status'] && is_string($row['releasedProfile']) && ImageProfile::valid($row['releasedProfile'], $row['hash']) && [] !== ($row['releasedVariants'] ?? []);
            $state = $released ? 'released' : ('failed' === $row['status'] ? 'failed' : (MediaReleaseRules::refusal($row) ?? 'releasable'));
            $items[$id] = ['version' => $row['version'], 'state' => $state, 'asset' => $this->authorization->isGranted('media.read', $id) ? $item : null];
        }

        return $items;
    }

    public function release(array $versions, string $actor, bool $validateOnly = false, bool $scheduled = false, array $names = [], ?\Closure $onRelease = null): array
    {
        if (count($versions) > 200 || !$this->entities->getConnection()->isTransactionActive()) {
            throw new \LogicException('Media publication requires a bounded batch and an open writing transaction.');
        }
        $prepared = [];
        $violations = [];
        $rows = $this->inventory(array_keys($versions));

        foreach ($versions as $id => $version) {
            $row = $rows[$id] ?? null;
            $code = null;
            $verified = null;

            if (null === $row) {
                $code = 'not_found';
            } elseif ('image' !== $row['kind']) {
                $code = 'invalid';
            } elseif ('ready' === $row['status'] && true === $this->item($row)['releaseCurrent'] && [] !== ($row['releasedVariants'] ?? [])) {
                // A repeated successful release is a no-op even with its original pre-release version.
                continue;
            } elseif (null !== $version && $row['version'] !== $version) {
                $code = 'version_conflict';
            } else {
                $code = MediaReleaseRules::refusal($row);

                if (null === $code) {
                    try {
                        $verified = $this->files->variants($id, $row['hash'], $row['variants']);
                    } catch (NotFoundHttpException) {
                        $code = 'invalid';
                    }
                }
            }

            if (null !== $code) {
                $violations[] = ['field' => 'releaseMedia.' . $id, 'code' => $code];
            } elseif (null !== $row && null !== $verified) {
                $prepared[] = [$row, $verified];
            }
        }

        if ([] !== $violations || $validateOnly) {
            return $violations;
        }

        foreach ($prepared as [$row, $verified]) {
            $evidence = MediaReleaseEvidence::forImage($row['hash'], $row['version'], $verified, $actor, $this->clock, $scheduled);
            $name = $names[strtolower($row['id'])] ?? null;
            // Scalar writes avoid loading/refreshing every image in the global lock. The caller owns the transaction.
            $profile = ImageProfile::fromVariants($row['id'], $row['hash'], $row['variants']);
            $updated = $this->entities->getConnection()->update('media_asset', [
                // The second write path of a release names like DoctrineMediaRelease does (#2596): only with the name
                // somebody was shown. A plan from before names existed, and a stored name that is none any more, leave
                // the image public under its plain address.
                'public_name'       => $row['publicName'] ?? (null === MediaPublicName::refusal($name) ? $name : null),
                'released_profile'  => $profile,
                'released_variants' => $verified,
                'release_evidence'  => MediaAsset::releaseRecord($row['releaseEvidence'], $row['releasedProfile'], $profile, $evidence),
                'release_revision'  => $row['releaseRevision'] + 1,
                'version'           => $row['version'] + 1,
            ], ['id' => $row['id'], 'version' => $row['version']], ['released_variants' => Types::JSON, 'release_evidence' => Types::JSON]);

            if (1 !== $updated) {
                return [['field' => 'releaseMedia.' . $row['id'], 'code' => 'version_conflict']];
            }
            $onRelease?->__invoke($row['id']);
            $known = $this->entities->getUnitOfWork()->tryGetById($row['id'], MediaAsset::class);

            if ($known instanceof MediaAsset) {
                $this->entities->detach($known);
            }

            // The commit is the caller's: the record with the name and the alt text follows it, under the lock.
            $this->records->after($this->lock, $row['id']);
        }

        return [];
    }

    public function requestedNames(mixed $items): ?array
    {
        return ReleaseMediaNames::of($items);
    }

    public function plannedNames(mixed $names, array $ids): array
    {
        return ReleaseMediaNames::planned($names, $ids);
    }

    /** @param list<string> $ids
     * @return array<string, array{id: string, hash: string, kind: string, status: string, version: int, releasedProfile: ?string, releasedVariants: ?array<mixed>, releaseEvidence: ?array<string, mixed>, releaseRevision: int, variants: list<array{name: string, mime: string, width: int, height: int, bytes: int, url: string}>, alt: array<string, string>, title: array<string, string>, publicName: ?string}> */
    private function inventory(array $ids): array
    {
        $ids = array_values(array_filter($ids, Uuid::isValid(...)));

        if ([] === $ids) {
            return [];
        }
        // Array hydration converts portable Doctrine types but bypasses the identity map and all lazy associations.
        $rows = $this->entities->createQuery('SELECT a, IDENTITY(a.folder) AS folderId FROM ' . MediaAsset::class . ' a WHERE a.trashed = false AND a.id IN (:ids)')
            ->setParameter('ids', $ids)->getArrayResult();
        $inventory = [];

        foreach ($rows as $row) {
            $asset = $row[0];
            $asset['folderId'] = $row['folderId'];
            $inventory[$asset['id']] = $asset;
        }

        return $inventory;
    }

    /** @param array<string, mixed> $row
     * @return array<string, mixed> */
    private function item(array $row, ?string $locale = null): array
    {
        $profile = ImageProfile::fromVariants($row['id'], $row['hash'], $row['variants']);
        $width = $row['releasedVariants'][0]['width'] ?? null;
        $item = array_intersect_key($row, array_flip(['id', 'kind', 'trashed', 'width', 'height', 'alt', 'title', 'version', 'key', 'status', 'caption', 'originalBytes', 'mime', 'folderId', 'formerFolderName', 'origin', 'releaseRevision']));
        $item['filename'] = null;
        $item['uploadedAt'] = $row['uploadedAt']?->format(DATE_ATOM);
        $item['variants'] = array_map(static fn (array $variant): array => array_replace($variant, ['url' => '/api/admin/media/' . $row['id'] . '/preview/' . $profile . '/' . $variant['width'] . '.webp']), null === $profile ? [] : $row['variants']);
        $item['releaseState'] = null === $row['releasedProfile'] ? 'protected' : 'public';
        $item['releaseCurrent'] = null !== $profile && $profile === $row['releasedProfile'];
        $job = $row['regeneration'];
        $item['regeneration'] = null === $job ? null : array_intersect_key($job, array_flip(['status', 'attempts', 'error', 'retryAt']));
        $item['publicName'] = $row['publicName'] ?? null;
        // What the release from this dialog would call the image, shown in its row before anyone confirms (#2596).
        $item['publicNameSuggestion'] = $this->names->preview('image', $row['title'], $row['alt'], $row['key'] ?? null, $row['filename'] ?? null, $locale);
        $item['publicUrl'] = null === $row['releasedProfile'] || 'ready' !== $row['status'] || null === $width ? null : MediaAddress::image($row['id'], $row['releasedProfile'], $row['publicName'] ?? null, $width);
        $item['originalUrl'] = '/api/admin/media/' . $row['id'] . '/original';

        if ('failed' === $row['status'] && null !== $row['errorCode']) {
            $item['error'] = ['code' => $row['errorCode']];
        }

        foreach (['alt', 'title', 'caption'] as $field) {
            $item[$field] = (object) $item[$field];
        }

        return $item;
    }
}
