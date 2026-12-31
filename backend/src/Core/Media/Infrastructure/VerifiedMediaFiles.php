<?php

declare(strict_types=1);

namespace App\Core\Media\Infrastructure;

use App\Core\Media\Application\DocumentCheck;
use App\Core\Media\Application\DocumentRejected;
use App\Core\Media\Application\ImageLimits;
use App\Core\Media\Domain\ImageProfile;
use App\Core\Shared\Application\StoragePath;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;

/** No client paths and no symlink components at, above or below the root, which the kernel resolved once (StorageRoot). Files are immutable under the application writer contract. */
final readonly class VerifiedMediaFiles
{
    public function __construct(#[Autowire('%app.media_dir%')] private string $storage)
    {
    }

    public function path(string $id, string $hash, ?int $width = null, ?string $profile = null): string
    {
        if (1 !== preg_match('/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/D', $id) || 1 !== preg_match('/^[a-f0-9]{64}$/D', $hash) || (null !== $width && ($width < 1 || $width > ImageLimits::EDGE))) {
            throw new NotFoundHttpException();
        }
        $profile ??= 'v1-' . $hash;

        if (!ImageProfile::valid($profile, $hash)) {
            throw new NotFoundHttpException();
        }
        $parts = null === $width ? ['private', $id, OriginalFile::find($this->storage, $id, $hash) ?? OriginalFile::LEGACY] : ['public', $id, $profile, $width . '.webp'];
        $path = StoragePath::real($this->storage, ...$parts) ?? throw new NotFoundHttpException();
        $root = realpath($this->storage);
        $resolved = realpath($path);

        if (false === $root || false === $resolved || !str_starts_with($resolved, $root . '/') || !is_file($resolved) || !is_readable($resolved)) {
            throw new NotFoundHttpException();
        }

        return $resolved;
    }

    /** @return array{bytes: int, checksum: string, mime: string, width: int, height: int} */
    public function inspect(string $path): array
    {
        $size = @filesize($path);

        if (false === $size || $size < 1 || $size > ImageLimits::BYTES * 4) {
            throw new NotFoundHttpException();
        }
        $dimensions = @getimagesize($path);
        $checksum = @hash_file('sha256', $path);
        $mime = @new \finfo(FILEINFO_MIME_TYPE)->file($path);

        if (false === $dimensions || false === $checksum || !in_array($mime, ['image/jpeg', 'image/png', 'image/webp'], true)) {
            throw new NotFoundHttpException();
        }

        return ['bytes' => $size, 'checksum' => $checksum, 'mime' => $mime, 'width' => $dimensions[0], 'height' => $dimensions[1]];
    }

    /**
     * Full proof of the stored original of a document: size, SHA-256 (the asset hash) and detected type. Hashing reads
     * the whole file, so it runs where the bytes are admitted, at the release, never per delivery.
     *
     * @return array{path: string, bytes: int, checksum: string, mime: string}
     */
    public function document(string $id, string $hash): array
    {
        $path = $this->path($id, $hash);
        $size = @filesize($path);
        $checksum = @hash_file('sha256', $path);

        if (false === $size || false === $checksum || $checksum !== $hash) {
            throw new NotFoundHttpException();
        }

        return ['path' => $path, ...$this->shape($path), 'bytes' => $size, 'checksum' => $checksum];
    }

    /**
     * Cheap check per delivery: a regular file below the storage root without links, the size recorded at import or
     * release, and the document shape (at most 512 inflated bytes for gzip). The content hash was proven when the bytes
     * were admitted (the files are immutable under the application writer contract), so GET, HEAD, Range and 304 do
     * not read a 20 MiB file again.
     *
     * @return array{path: string, bytes: int, checksum: string, mime: string}
     */
    public function documentFile(string $id, string $hash, int $bytes): array
    {
        $path = $this->path($id, $hash);

        if (@filesize($path) !== $bytes) {
            throw new NotFoundHttpException();
        }

        return ['path' => $path, ...$this->shape($path), 'bytes' => $bytes, 'checksum' => $hash];
    }

    /** @return list<array{name: string, mime: string, width: int, height: int, bytes: int, checksum: string}> the release evidence of a document */
    public function documentVariants(string $id, string $hash): array
    {
        $document = $this->document($id, $hash);

        return [['name' => str_starts_with(basename($document['path']), 'original-') ? 'versioned' : 'document', 'mime' => $document['mime'], 'width' => 0, 'height' => 0, 'bytes' => $document['bytes'], 'checksum' => $document['checksum']]];
    }

    /** @param list<array{name: string, mime: string, width: int, height: int, bytes: int, url: string}> $variants
     * @return list<array{name: string, mime: string, width: int, height: int, bytes: int, checksum: string}> */
    public function variants(string $id, string $hash, array $variants): array
    {
        if ([] === $variants || count($variants) > 16) {
            throw new NotFoundHttpException();
        }
        $profile = ImageProfile::fromVariants($id, $hash, $variants);

        if (null === $profile) {
            throw new NotFoundHttpException();
        }
        $verified = [];

        foreach ($variants as $variant) {
            $actual = $this->inspect($this->path($id, $hash, $variant['width'], $profile));

            if ('w' . $variant['width'] !== $variant['name'] || 'image/webp' !== $actual['mime'] || $actual['width'] !== $variant['width'] || $actual['height'] !== $variant['height'] || $actual['bytes'] !== $variant['bytes'] || isset($verified[$variant['width']])) {
                throw new NotFoundHttpException();
            }
            $verified[$variant['width']] = ['name' => $variant['name']] + $actual;
        }
        ksort($verified);

        return array_values($verified);
    }

    /** @return array{mime: string} */
    private function shape(string $path): array
    {
        try {
            return ['mime' => DocumentCheck::inspect($path)];
        } catch (DocumentRejected) {
            throw new NotFoundHttpException();
        }
    }
}
