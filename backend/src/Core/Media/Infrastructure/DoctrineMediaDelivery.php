<?php

declare(strict_types=1);

namespace App\Core\Media\Infrastructure;

use App\Core\Media\Application\MediaDelivery;
use App\Core\Media\Application\MediaFile;
use App\Core\Media\Domain\DocumentProfile;
use App\Core\Media\Domain\ImageProfile;
use App\Core\Media\Domain\MediaAddress;
use App\Core\Media\Domain\MediaAsset;
use Doctrine\DBAL\Exception as DatabaseException;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\HttpKernel\Exception\ServiceUnavailableHttpException;
use Symfony\Component\Uid\Uuid;

final readonly class DoctrineMediaDelivery implements MediaDelivery
{
    public function __construct(private EntityManagerInterface $entities, private VerifiedMediaFiles $files)
    {
    }

    public function preview(string $id, string $profile, int $width, bool $public): MediaFile
    {
        $row = $this->row($id, staffProfile: $public ? null : $profile);
        $hash = $row['hash'];
        $variants = $public ? $row['releasedVariants'] : $row['variants'];

        if ($public && null !== $row['releasedProfile'] && $row['releasedProfile'] !== $profile) {
            // The files of a former release stay where they are. Every other address that was public moves on.
            $variants = $row['releaseEvidence']['replaced'][$profile] ?? null;
            $hash = substr($profile, 3);

            if (null === $variants && null !== ($successor = $this->successor($row, $profile))) {
                [$next, $released] = $successor;

                if (null !== $target = $this->releasedWidth($released, $width)) {
                    return $this->preview($id, $next, $target, true);
                }
            }
        }

        if ('ready' !== $row['status'] || 'image' !== $row['kind'] || !ImageProfile::valid($profile, $hash) || ($public ? null === $row['releasedProfile'] : ImageProfile::fromVariants($row['id'], $row['hash'], $row['variants']) !== $profile)) {
            throw new NotFoundHttpException();
        }
        $variant = null;

        if (is_array($variants) && count($variants) <= 16) {
            foreach ($variants as $candidate) {
                if (is_array($candidate) && ($candidate['width'] ?? null) === $width) {
                    $variant = $candidate;

                    break;
                }
            }
        }

        if (null === $variant || ($variant['name'] ?? null) !== 'w' . $width || ($variant['mime'] ?? null) !== 'image/webp') {
            throw new NotFoundHttpException();
        }
        $path = $this->files->path($row['id'], $hash, $width, $profile);
        $actual = $this->files->inspect($path);

        if ($actual['width'] !== $width || $actual['height'] !== ($variant['height'] ?? null) || $actual['bytes'] !== ($variant['bytes'] ?? null) || 'image/webp' !== $actual['mime'] || ($public && $actual['checksum'] !== ($variant['checksum'] ?? null))) {
            throw new NotFoundHttpException();
        }

        return new MediaFile($path, 'image/webp', $actual['checksum'], $row['releaseRevision'], address: $public ? MediaAddress::image($row['id'], $profile, $row['publicName'], $width) : null);
    }

    public function publicDocument(string $id, string $profile): MediaFile
    {
        $row = $this->row($id);

        // Only a released document: an image original (EXIF, GPS) never becomes public through this route.
        $current = $row['releasedProfile'];
        $published = $row['releaseEvidence']['published'] ?? [];

        if ('document' !== $row['kind'] || 'ready' !== $row['status'] || null === $current
            || ($current !== $profile && (!is_array($published) || !in_array($profile, $published, true)))) {
            throw new NotFoundHttpException();
        }
        $released = is_array($row['releasedVariants']) ? ($row['releasedVariants'][0] ?? null) : null;
        $bytes = is_array($released) ? ($released['bytes'] ?? null) : null;

        // The release proved the hash; here only the recorded size and document shape are checked, not the full file again.
        $hash = $released['checksum'] ?? null;

        if (!is_int($bytes) || !is_string($hash) || !DocumentProfile::valid($current, $hash)) {
            throw new NotFoundHttpException();
        }
        $actual = $this->files->documentFile($row['id'], $hash, $bytes);

        // A missing replacement must never fall back to a same-sized first upload.
        if ('versioned' === ($released['name'] ?? null) && !str_starts_with(basename($actual['path']), 'original-' . $hash . '.')) {
            throw new NotFoundHttpException();
        }

        if (($released['mime'] ?? null) !== $actual['mime']) {
            throw new NotFoundHttpException();
        }

        $address = MediaAddress::document($row['id'], $current, $row['publicName'], $actual['mime']) ?? throw new NotFoundHttpException();

        // A visitor saves a named document under the name in its address. A document without a name keeps the download
        // name it had before names existed: the stem of a plain file name, else `document-<id>`.
        $name = MediaAddress::name($row['publicName']);

        return new MediaFile($actual['path'], $actual['mime'], $actual['checksum'], $row['releaseRevision'], null === $name ? $this->downloadName($row, $actual['mime']) : $this->withExtension($name, $actual['mime']), $address);
    }

    public function original(string $id): MediaFile
    {
        $row = $this->row($id, original: true);

        if ('document' === $row['kind']) {
            $document = $this->files->documentFile($row['id'], $row['hash'], $row['originalBytes'] ?? throw new NotFoundHttpException());

            // An unversioned path can be the first upload or a fallback after a missing replacement.
            if (!str_starts_with(basename($document['path']), 'original-' . $row['hash'] . '.') && @hash_file('sha256', $document['path']) !== $row['hash']) {
                throw new NotFoundHttpException();
            }

            return new MediaFile($document['path'], $document['mime'], $document['checksum'], filename: $this->downloadName($row, $document['mime']));
        }
        $path = $this->files->path($row['id'], $row['hash']);
        $actual = $this->files->inspect($path);

        if ($actual['checksum'] !== $row['hash']) {
            throw new NotFoundHttpException();
        }
        // No uploaded filename or MIME is trusted as a response header.
        $extension = match ($actual['mime']) {
            'image/jpeg' => 'jpg', 'image/png' => 'png', default => 'webp'
        };

        return new MediaFile($path, $actual['mime'], $actual['checksum'], filename: $this->stem($row, 'image-') . '.' . $extension);
    }

    /**
     * Where a former public address moves to (#2598), as the profile and its files. An older encoding goes to a later
     * one of the same file, released now or still kept from before a replacement. An address whose file is not public
     * any more, withdrawn and released again since, goes to what is released now. An address that never was public
     * and is no older encoding stays unknown. The target is released or kept, so it is answered without another step.
     *
     * @param array{releasedProfile: ?string, releasedVariants: mixed, releaseEvidence: ?array<string, mixed>} $row
     *
     * @return array{string, mixed}|null
     */
    private function successor(array $row, string $profile): ?array
    {
        $current = (string) $row['releasedProfile'];
        $kept = is_array($row['releaseEvidence']['replaced'] ?? null) ? $row['releaseEvidence']['replaced'] : [];

        foreach ([$current => $row['releasedVariants']] + $kept as $candidate => $variants) {
            if (ImageProfile::before($profile, (string) $candidate)) {
                return [(string) $candidate, $variants];
            }
        }
        $published = $row['releaseEvidence']['published'] ?? [];

        return is_array($published) && in_array($profile, $published, true) ? [$current, $row['releasedVariants']] : null;
    }

    /**
     * The width of the released profile that stands for a width of an older one: the same when it exists, else the next
     * larger, else the largest. A picture is never answered by a smaller one while a larger one is there.
     */
    private function releasedWidth(mixed $variants, int $width): ?int
    {
        $widths = [];

        foreach (is_array($variants) && count($variants) <= 16 ? $variants : [] as $variant) {
            if (is_array($variant) && is_int($variant['width'] ?? null)) {
                $widths[] = $variant['width'];
            }
        }
        sort($widths);
        $larger = array_values(array_filter($widths, static fn (int $candidate): bool => $candidate >= $width));

        return $larger[0] ?? ([] === $widths ? null : array_last($widths));
    }

    /** @param array{id: string, filename: ?string} $row */
    private function stem(array $row, string $fallback): string
    {
        $name = $row['filename'];

        return is_string($name) && 1 === preg_match('/^[a-zA-Z0-9][a-zA-Z0-9 ._-]{0,199}$/D', $name) ? pathinfo($name, PATHINFO_FILENAME) : $fallback . $row['id'];
    }

    /** The name the staff download is saved under: a conservative stem of the stored name, the extension of the detected type. */
    /** @param array{id: string, filename: ?string} $row */
    private function downloadName(array $row, string $mime): string
    {
        return $this->withExtension($this->stem($row, 'document-'), $mime);
    }

    /** A compressed archive is saved as `.tar.gz`, whatever its address ends in. */
    private function withExtension(string $stem, string $mime): string
    {
        if ('application/gzip' === $mime) {
            $stem = preg_replace('/\.tar$/iD', '', $stem) ?? $stem;

            return $stem . '.tar.gz';
        }

        return $stem . '.' . (DocumentProfile::EXTENSIONS[$mime] ?? 'bin');
    }

    /** @return array{id: string, hash: string, status: string, kind: string, variants: list<array{url: string, width: int}>, releasedProfile: ?string, releasedVariants: mixed, releaseEvidence: ?array<string, mixed>, releaseRevision: int, filename: ?string, originalBytes: ?int, publicName: ?string} */
    private function row(string $id, ?string $staffProfile = null, bool $original = false): array
    {
        if (!Uuid::isValid($id) || strtolower($id) !== $id) {
            throw new NotFoundHttpException();
        }

        try {
            // Scalar hydration deliberately avoids the identity map and cross-request authorization caches.
            $query = $this->entities->createQueryBuilder()->select('a.id, a.hash, a.status, a.kind, a.variants, a.releasedProfile, a.releasedVariants, a.releaseEvidence, a.releaseRevision, a.filename, a.originalBytes, a.publicName')->from(MediaAsset::class, 'a')->where('a.id = :id')->setParameter('id', $id);

            if (null !== $staffProfile || $original) {
                $query->addSelect('a.regeneration');
            }

            if (null === $staffProfile) {
                $query->andWhere('a.trashed = false');
            }
            $row = $query->getQuery()->getOneOrNullResult();
        } catch (DatabaseException) {
            throw new ServiceUnavailableHttpException();
        }

        // Only staff queries select the staged source. Existing preview links still name the active one.
        if (isset($row['regeneration']['staged']) && ($original || (null !== $staffProfile && ImageProfile::valid($staffProfile, $row['regeneration']['staged']['hash'])))) {
            $row['hash'] = $row['regeneration']['staged']['hash'];
            $row['variants'] = $row['regeneration']['staged']['variants'];
        }

        return $row ?? throw new NotFoundHttpException();
    }
}
