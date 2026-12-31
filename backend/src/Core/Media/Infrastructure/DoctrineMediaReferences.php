<?php

declare(strict_types=1);

namespace App\Core\Media\Infrastructure;

use App\Core\Media\Application\MediaPreviews;
use App\Core\Media\Application\MediaReferences;
use App\Core\Media\Domain\DocumentProfile;
use App\Core\Media\Domain\ImageProfile;
use App\Core\Media\Domain\MediaAddress;
use App\Core\Media\Domain\MediaAsset;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\Uid\Uuid;

final readonly class DoctrineMediaReferences implements MediaReferences, MediaPreviews
{
    public function __construct(private EntityManagerInterface $entities)
    {
    }

    public function publicImage(?string $id, string $locale): ?array
    {
        return null === $id ? null : ($this->publicImages([$id], $locale)[strtolower($id)] ?? null);
    }

    public function publicImageByKey(string $key, string $locale): ?array
    {
        $row = $this->entities->createQueryBuilder()->select('a.id')->from(MediaAsset::class, 'a')->where('a.trashed = false AND a.key = :key AND a.kind = :kind AND a.status = :status')
            ->setParameter('key', $key)->setParameter('kind', 'image')->setParameter('status', 'ready')->setMaxResults(1)->getQuery()->getOneOrNullResult();

        return \is_array($row) ? $this->publicImage($row['id'], $locale) : null;
    }

    public function publicDocumentByKey(string $key, string $locale): ?array
    {
        /** @var array{hash: string, releasedVariants: ?list<array{bytes: int, checksum: string}>, title: array<string, string>, mime: ?string, originalBytes: ?int, releasedProfile: ?string, publicName: ?string, id: string}|null $row */
        $row = $this->entities->createQueryBuilder()->select('a.id, a.hash, a.title, a.mime, a.originalBytes, a.releasedVariants, a.releasedProfile, a.publicName')->from(MediaAsset::class, 'a')
            ->where('a.trashed = false AND a.key = :key AND a.kind = :kind AND a.status = :status AND a.releasedProfile IS NOT NULL')
            ->setParameter('key', $key)->setParameter('kind', 'document')->setParameter('status', 'ready')->setMaxResults(1)->getQuery()->getOneOrNullResult();
        $url = null === $row || null === $row['releasedProfile'] || !DocumentProfile::valid($row['releasedProfile'], $row['releasedVariants'][0]['checksum'] ?? $row['hash']) ? null : MediaAddress::document($row['id'], $row['releasedProfile'], $row['publicName'], $row['mime'] ?? '');

        if (null === $row || null === $url || null === $row['originalBytes']) {
            return null;
        }
        $titles = array_filter($row['title'], static fn (mixed $text): bool => is_string($text) && '' !== trim($text));

        return ['url' => $url, 'title' => $titles[$locale] ?? (string) (false === ($first = reset($titles)) ? '' : $first), 'mime' => (string) $row['mime'], 'bytes' => $row['releasedVariants'][0]['bytes'] ?? $row['originalBytes']];
    }

    public function readyDocument(string $id): bool
    {
        return Uuid::isValid($id) && null !== $this->entities->createQueryBuilder()
            ->select('a.id')->from(MediaAsset::class, 'a')
            ->where('a.id = :id AND a.kind = :kind AND a.status = :status AND a.trashed = false')
            ->setParameter('id', $id)->setParameter('kind', 'document')->setParameter('status', 'ready')
            ->getQuery()->getOneOrNullResult();
    }

    public function publicDocuments(array $ids): array
    {
        $ids = array_values(array_unique(array_map(strtolower(...), array_filter($ids, Uuid::isValid(...)))));
        $result = [];

        // In portions: a long text may link many documents, and no engine gets a list without a bound.
        foreach (array_chunk($ids, 500) as $portion) {
            $rows = $this->entities->createQueryBuilder()->select('a.id, a.hash, a.releasedVariants, a.mime, a.releasedProfile, a.publicName')->from(MediaAsset::class, 'a')
                ->where('a.trashed = false AND a.id IN (:ids) AND a.status = :status AND a.kind = :kind AND a.releasedProfile IS NOT NULL')->setParameter('ids', $portion)->setParameter('status', 'ready')->setParameter('kind', 'document')->getQuery()->getArrayResult();

            /** @var array{id: string, hash: string, releasedVariants: ?list<array{checksum: string}>, mime: ?string, releasedProfile: string, publicName: ?string} $row */
            foreach ($rows as $row) {
                $url = DocumentProfile::valid($row['releasedProfile'], $row['releasedVariants'][0]['checksum'] ?? $row['hash']) ? MediaAddress::document($row['id'], $row['releasedProfile'], $row['publicName'], $row['mime'] ?? '') : null;

                if (null !== $url) {
                    $result[$row['id']] = $url;
                }
            }
        }

        return $result;
    }

    public function publicState(array $ids): string
    {
        $rows = [];

        foreach (array_chunk(array_values(array_unique(array_map(strtolower(...), array_filter($ids, Uuid::isValid(...))))), 500) as $portion) {
            array_push($rows, ...$this->entities->createQueryBuilder()->select('a.id, a.kind, a.status, a.trashed, a.hash, a.mime, a.alt, a.releasedProfile, a.releasedVariants, a.publicName')->from(MediaAsset::class, 'a')
                ->where('a.id IN (:ids)')->setParameter('ids', $portion)->orderBy('a.id')->getQuery()->getArrayResult());
        }

        return hash('sha256', json_encode($rows, \JSON_THROW_ON_ERROR));
    }

    public function publicImages(array $ids, string $locale): array
    {
        return $this->images($ids, $locale, true);
    }

    public function previewImages(array $ids, string $locale): array
    {
        return $this->images($ids, $locale, false);
    }

    /** @param list<string> $ids
     * @return array<string, array{variants: list<array{url: string, width: int, height: int, mime: string}>, alt: string}> */
    private function images(array $ids, string $locale, bool $public): array
    {
        $ids = array_values(array_unique(array_map(strtolower(...), array_filter($ids, Uuid::isValid(...)))));

        if ([] === $ids) {
            return [];
        }
        // Scalar projections never reuse stale managed entities after concurrent deletion.
        $rows = $this->entities->createQueryBuilder()->select('a.id, a.hash, a.variants, a.alt, a.releasedProfile, a.releasedVariants, a.publicName')->from(MediaAsset::class, 'a')
            ->where('a.trashed = false AND a.id IN (:ids) AND a.status = :status AND a.kind = :kind')->setParameter('ids', $ids)->setParameter('status', 'ready')->setParameter('kind', 'image')->getQuery()->getArrayResult();
        $result = [];

        /** @var array{id: string, hash: string, releasedProfile: ?string, releasedVariants: ?list<array{width: int, height: int, mime: string}>, variants: list<array{url: string, width: int, height: int, mime: string}>, alt: array<string, string>, publicName: ?string} $row */
        foreach ($rows as $row) {
            $profile = $public ? $row['releasedProfile'] : ImageProfile::fromVariants($row['id'], $row['hash'], $row['variants']);

            if (null === $profile || !ImageProfile::valid($profile, $row['hash'])) {
                continue;
            }
            // A public address carries the name; the staff preview stays as it is.
            $url = static fn (int $width): string => $public ? MediaAddress::image($row['id'], $profile, $row['publicName'], $width) : '/api/admin/media/' . $row['id'] . '/preview/' . $profile . '/' . $width . '.webp';
            $variants = array_map(static fn (array $v): array => ['url' => $url($v['width']), 'width' => $v['width'], 'height' => $v['height'], 'mime' => $v['mime']], $public ? ($row['releasedVariants'] ?? []) : $row['variants']);

            if ([] !== $variants) {
                $result[$row['id']] = ['variants' => $variants, 'alt' => $row['alt'][$locale] ?? ''];
            }
        }

        return $result;
    }
}
