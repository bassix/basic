<?php

declare(strict_types=1);

namespace App\Core\Media\Infrastructure;

use App\Core\Media\Application\MediaWriteLock;
use App\Core\Media\Application\PublicMediaUses;
use App\Core\Media\Application\ReleaseInventory;
use App\Core\Media\Domain\ImageProfile;
use App\Core\Media\Domain\MediaAsset;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\StoragePath;
use App\Core\Shared\Application\Transaction;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\Uid\Uuid;

final readonly class DoctrineReleaseInventory implements ReleaseInventory
{
    public function __construct(private EntityManagerInterface $entities, private PublicMediaUses $evidence, private VerifiedMediaFiles $files, private MediaWriteLock $lock, private Clock $clock, private Transaction $transaction, #[Autowire('%app.media_dir%')] private string $storage)
    {
    }

    public function report(\DateTimeImmutable $time, array $external = []): array
    {
        return $this->snapshot($time, $external);
    }

    public function apply(array $report, string $digest, array $approved, string $actor, string $approval): array
    {
        if (1 !== preg_match('/^[a-f0-9]{64}$/D', $digest) || ($report['digest'] ?? null) !== $digest || $this->digest($report) !== $digest || [] === $approved || count($approved) > 50000 || count(array_unique($approved)) !== count($approved) || !is_string($report['time'] ?? null) || !is_array($report['external'] ?? null) || 1 !== preg_match('/^[a-zA-Z0-9@._:-]{1,200}$/D', $actor) || 1 !== preg_match('/^[a-zA-Z0-9 ._:#\/-]{1,200}$/D', $approval)) {
            throw new Rejected(Rejection::Validation);
        }

        foreach ($approved as $id) {
            if (!Uuid::isValid($id)) {
                throw new Rejected(Rejection::Validation);
            }
        }
        sort($approved);

        try {
            $time = new \DateTimeImmutable($report['time']);
        } catch (\Exception) {
            throw new Rejected(Rejection::Validation);
        }

        return $this->lock->run(fn (): array => $this->transaction->runWriting(function () use ($report, $digest, $approved, $actor, $approval, $time): array {
            $fresh = $this->snapshot($time, $report['external'], $digest, $approved, $actor, $approval);

            // A scheduled post can become public without any version changing.
            if ($fresh['digest'] !== $digest || $this->evidence->at($time) !== $this->evidence->at($this->clock->now())) {
                throw new Rejected(Rejection::VersionConflict);
            }
            $candidates = array_column($fresh['candidates'], null, 'id');

            if ([] !== array_diff($approved, array_keys($candidates))) {
                throw new Rejected(Rejection::Validation);
            }
            $released = 0;
            $unchanged = 0;

            foreach ($approved as $id) {
                $asset = $this->entities->find(MediaAsset::class, $id) ?? throw new Rejected(Rejection::VersionConflict);
                $this->entities->refresh($asset);
                $candidate = $candidates[$id];

                if ($this->identicalDecision($this->releaseState($asset), $digest, $approved, $actor, $approval)) {
                    ++$unchanged;

                    continue;
                }

                if ($asset->version !== $candidate['version'] || $asset->releaseRevision !== $candidate['releaseRevision']) {
                    throw new Rejected(Rejection::VersionConflict);
                }

                // No name is given here (#2596): the inventory shows no name before it is public, so the image keeps the plain address.
                $asset->decideRelease($candidate['variants'], ['schema' => 1, 'policy' => 'verified-image-v1', 'kind' => 'inventory', 'actor' => $actor, 'approval' => $approval, 'time' => $this->clock->now()->format(DATE_ATOM), 'reportDigest' => $digest, 'approvedDigest' => hash('sha256', implode(',', $approved)), 'sourceHash' => $asset->hash, 'assetVersion' => $asset->version, 'releaseRevision' => $asset->releaseRevision, 'previousProfile' => $asset->releasedProfile, 'profileDigest' => hash('sha256', json_encode($candidate['variants'], JSON_THROW_ON_ERROR)), 'sourceCount' => count($candidate['evidence']), 'sourceDigest' => hash('sha256', json_encode($candidate['evidence'], JSON_THROW_ON_ERROR)), 'sources' => array_slice($candidate['evidence'], 0, 64)]);
                ++$released;
            }

            return ['released' => $released, 'unchanged' => $unchanged];
        }));
    }

    /** @param array<string, string> $external
     * @param list<string> $approved
     *
     * @return array<string, mixed> */
    private function snapshot(\DateTimeImmutable $time, array $external, ?string $applying = null, array $approved = [], string $actor = '', string $approval = ''): array
    {
        foreach ($external as $id => $reason) {
            if (!Uuid::isValid($id) || !is_string($reason) || '' === trim($reason) || strlen($reason) > 200 || 1 === preg_match('/[\x00-\x1f\x7f]/', $reason)) {
                throw new Rejected(Rejection::Validation);
            }
        }
        ksort($external);
        $sources = $this->evidence->at($time);
        $uses = [];
        $scheduled = [];

        foreach ($sources as $source) {
            if ('current' === $source['state']) {
                $uses[$source['assetId']][] = $source;
            } else {
                $scheduled[] = $source;
            }
        }

        foreach ($external as $id => $reason) {
            $uses[$id][] = ['assetId' => $id, 'source' => 'operator-external-use', 'reason' => $reason];
        }
        $candidates = [];
        $unknown = [];
        $invalid = [];
        $known = [];
        $trash = [];
        $expectedFiles = [];
        $images = [];
        $after = '';

        do {
            /** @var list<array{id: string, hash: string, kind: string, trashed: bool, status: string, version: int, releaseRevision: int, releasedProfile: ?string, releasedVariants: ?list<array{width: int}>, releaseEvidence: ?array<string, mixed>, alt: array<string, string>, title: array<string, string>, regeneration: ?array{replacement?: array{hash: string}}, variants: list<array{name: string, mime: string, width: int, height: int, bytes: int, url: string}>}> $assets */
            $assets = $this->entities->createQueryBuilder()->select('a.id, a.hash, a.trashed, a.status, a.version, a.releaseRevision, a.releasedProfile, a.releasedVariants, a.releaseEvidence, a.variants, a.kind, a.regeneration, a.alt, a.title')->from(MediaAsset::class, 'a')->where('a.id > :after')->setParameter('after', $after)->orderBy('a.id', 'ASC')->setMaxResults(100)->getQuery()->getArrayResult();

            foreach ($assets as $asset) {
                $after = $asset['id'];
                $known[$asset['id']] = true;

                if ('image' === $asset['kind']) {
                    $images[$asset['id']] = true;
                    $expectedFiles['private/' . $asset['id'] . '/' . MediaRecords::RETENTION] = true;
                }

                if ($asset['trashed']) {
                    $trash[$asset['id']] = true;
                }

                foreach ([...OriginalFile::names($asset['hash']), 'lock', MediaRecords::RECORD] as $name) {
                    $expectedFiles['private/' . $asset['id'] . '/' . $name] = true;
                }

                if (isset($asset['regeneration']['replacement'])) {
                    foreach (OriginalFile::names($asset['regeneration']['replacement']['hash']) as $name) {
                        $expectedFiles['private/' . $asset['id'] . '/' . $name] = true;
                    }
                }
                $released = $asset['releaseEvidence']['replaced'] ?? [];

                if (null !== $asset['releasedProfile']) {
                    $released[$asset['releasedProfile']] = $asset['releasedVariants'] ?? [];
                }

                foreach ($released as $releasedProfile => $releasedVariants) {
                    foreach ($releasedVariants as $variant) {
                        $expectedFiles['public/' . $asset['id'] . '/' . $releasedProfile . '/' . $variant['width'] . '.webp'] = true;
                    }
                }

                // The inventory decides the legacy public image previews; a document is released only by an explicit action.
                if ('document' === $asset['kind']) {
                    // A replacement may be waiting while the previous original is still public.
                    if (null !== $asset['releasedProfile']) {
                        foreach (OriginalFile::names(substr($asset['releasedProfile'], 3)) as $name) {
                            $expectedFiles['private/' . $asset['id'] . '/' . $name] = true;
                        }
                    }

                    continue;
                }

                $profile = ImageProfile::fromVariants($asset['id'], $asset['hash'], $asset['variants']);

                foreach ($asset['variants'] as $variant) {
                    $expectedFiles['public/' . $asset['id'] . '/' . $profile . '/' . $variant['width'] . '.webp'] = true;
                }

                if ($asset['trashed']) {
                    continue;
                }

                if (!isset($uses[$asset['id']])) {
                    $unknown[] = ['id' => $asset['id'], 'version' => $asset['version'], 'status' => $asset['status']];
                } elseif (null === $asset['releasedProfile'] && !MediaAsset::described($asset['kind'], $asset['title'], $asset['alt'])) {
                    // An approval of the report releases nothing without a description (#2598); the report names it.
                    $invalid[] = ['id' => $asset['id'], 'reason' => 'alt_missing'];
                } else {
                    try {
                        if ('ready' !== $asset['status']) {
                            throw new NotFoundHttpException();
                        }
                        $variants = $this->files->variants($asset['id'], $asset['hash'], $asset['variants']);
                        $same = null !== $applying && $this->identicalDecision($asset, $applying, $approved, $actor, $approval);
                        $decision = $asset['releaseEvidence']['decision'] ?? [];
                        $candidates[] = ['id' => $asset['id'], 'version' => $same ? $decision['assetVersion'] : $asset['version'], 'releaseRevision' => $same ? $decision['releaseRevision'] : $asset['releaseRevision'], 'releasedProfile' => $same ? $decision['previousProfile'] : $asset['releasedProfile'], 'profile' => $profile, 'variants' => $variants, 'evidence' => $uses[$asset['id']]];
                    } catch (NotFoundHttpException) {
                        $invalid[] = ['id' => $asset['id'], 'reason' => 'unavailable-preview'];
                    }
                }
                // Scalar hydration keeps the identity map bounded and excludes private metadata/body text.
            }
        } while (100 === count($assets));

        foreach (array_diff(array_keys($uses), array_keys($known)) as $id) {
            $invalid[] = ['id' => $id, 'reason' => 'missing-asset'];
        }
        $orphans = [];

        foreach (['private', 'public', 'protected'] as $area) {
            $directory = StoragePath::folder($this->storage, $area);

            if (!is_dir($directory)) {
                continue;
            }
            $iterator = new \RecursiveIteratorIterator(new \RecursiveDirectoryIterator($directory, \FilesystemIterator::SKIP_DOTS), \RecursiveIteratorIterator::SELF_FIRST);

            foreach ($iterator as $entry) {
                $relative = substr($entry->getPathname(), strlen($this->storage) + 1);

                // Tombstones are kept forever, one per delete: they are not orphans and must not move the report digest.
                if (str_starts_with($relative, 'private/' . MediaRecords::TOMBSTONES . '/') || 'private/' . MediaRecords::TOMBSTONES === $relative) {
                    continue;
                }

                // Trash owns its retained renditions, including profiles whose public grant was revoked.
                $parts = explode('/', $relative);
                $retained = ('public' === $parts[0] && isset($trash[$parts[1] ?? '']))
                    || ('private' === $parts[0] && 3 === count($parts) && isset($images[$parts[1]])
                        && 1 === preg_match('/^original-([a-f0-9]{64})\.(?:jpg|png|webp)$/D', $parts[2], $match)
                        && !$entry->isLink() && $entry->isFile() && !isset($expectedFiles[$relative])
                        && $match[1] === @hash_file('sha256', $entry->getPathname()));

                if ($entry->isLink() || (!$entry->isDir() && !$entry->isFile()) || (!$retained && !$entry->isDir() && !isset($expectedFiles[$relative]))) {
                    $orphans[] = $relative;
                }
            }
        }
        sort($orphans);
        $report = ['schema' => 1, 'policy' => 'verified-image-v1', 'sourceRevision' => $this->evidence->revision(), 'time' => $time->setTimezone(new \DateTimeZone('UTC'))->format(DATE_ATOM), 'external' => $external, 'candidates' => $candidates, 'scheduled' => $scheduled, 'unknown' => $unknown, 'invalid' => $invalid, 'orphanEntries' => $orphans];
        $report['digest'] = $this->digest($report);

        return $report;
    }

    /** @param array{hash: string, version: int, releaseRevision: int, releasedProfile: ?string, releaseEvidence: ?array<string, mixed>} $asset
     * @param list<string> $approved */
    private function identicalDecision(array $asset, string $digest, array $approved, string $actor, string $approval): bool
    {
        $decision = $asset['releaseEvidence']['decision'] ?? [];

        return 'inventory' === ($decision['kind'] ?? null) && $digest === ($decision['reportDigest'] ?? null) && $actor === ($decision['actor'] ?? null) && $approval === ($decision['approval'] ?? null) && hash('sha256', implode(',', $approved)) === ($decision['approvedDigest'] ?? null) && $asset['version'] === ($decision['assetVersion'] ?? -2) + 1 && $asset['releaseRevision'] === ($decision['releaseRevision'] ?? -2) + 1 && null !== $asset['releasedProfile'] && ImageProfile::valid($asset['releasedProfile'], $asset['hash']);
    }

    /** @return array{hash: string, version: int, releaseRevision: int, releasedProfile: ?string, releaseEvidence: ?array<string, mixed>} */
    private function releaseState(MediaAsset $asset): array
    {
        return ['hash' => $asset->hash, 'version' => $asset->version, 'releaseRevision' => $asset->releaseRevision, 'releasedProfile' => $asset->releasedProfile, 'releaseEvidence' => $asset->releaseEvidence];
    }

    /** @param array<string, mixed> $report */
    private function digest(array $report): string
    {
        unset($report['digest']);

        return hash('sha256', json_encode($report, JSON_THROW_ON_ERROR|JSON_UNESCAPED_SLASHES));
    }
}
