<?php

declare(strict_types=1);

namespace App\Core\Media\Domain;

class MediaAsset
{
    public readonly string $kind;
    public ?string $key = null;

    /** Actor-bound upload replay key; never exposed in a media DTO. */
    public ?string $uploadOperation = null;
    public ?MediaFolder $folder = null;
    public ?string $formerFolderName = null;

    /** @var array<string, string> */
    public array $alt = [];

    /** @var array<string, string> */
    public array $title = [];

    /** @var array<string, string> */
    public array $caption = [];
    public ?string $filename = null;
    public ?int $originalBytes = null;
    public ?string $mime = null;
    public ?\DateTimeImmutable $uploadedAt = null;
    public string $searchText = '';
    public string $nameSort = '';

    public private(set) string $status = 'processing';
    public private(set) bool $trashed = false;
    public private(set) ?string $errorCode = null;
    public int $width = 0;
    public int $height = 0;

    /** @var list<array{name: string, mime: string, width: int, height: int, bytes: int, url: string}> */
    public private(set) array $variants = [];
    public private(set) int $version = 1;
    public private(set) ?string $releasedProfile = null;

    /** @var list<array{name: string, mime: string, width: int, height: int, bytes: int, checksum: string}>|null */
    public private(set) ?array $releasedVariants = null;
    public private(set) int $releaseRevision = 0;

    /** The speaking part of the public address (#2596). Null until a release somebody makes or an editor names the medium; without it the address is the plain one. */
    public private(set) ?string $publicName = null;

    /** @var array<string, mixed>|null */
    public private(set) ?array $releaseEvidence = null;

    /** @var array{generation: string, status: string, attempts: int, error: ?string, retryAt: int, staged?: array{hash: string, mime: string, originalBytes: int, width: int, height: int, variants: list<array{name: string, mime: string, width: int, height: int, bytes: int, url: string}>}, replacement?: array{hash: string, mime: string, bytes: int, releasedProfile?: ?string, releaseRevision?: int}}|null */
    public private(set) ?array $regeneration = null;

    /** @param string $kind `image` (converted by the media worker) or `document` (an allowlisted file, stored unchanged) */
    public function __construct(public readonly string $id, public private(set) string $hash, string $kind = 'image', public readonly ?string $origin = null)
    {
        if (!in_array($kind, ['image', 'document'], true)) {
            throw new \InvalidArgumentException('Unknown media kind.');
        }
        $this->kind = $kind;
    }

    /**
     * Whether a medium has the text a release needs (#2598): the alt text of an image, the title of a document, written
     * in at least one language.
     */
    public static function described(mixed $kind, mixed $title, mixed $alt): bool
    {
        $label = 'document' === $kind ? $title : $alt;

        return [] !== array_filter(is_array($label) ? $label : [], static fn (mixed $text): bool => is_string($text) && '' !== trim($text));
    }

    /**
     * Every release through the entity passes here. A first release needs the description, so no caller can leave it
     * out; a medium that is public already keeps its release when its previews are renewed.
     *
     * @param list<array{name: string, mime: string, width: int, height: int, bytes: int, checksum: string}>|null $variants
     * @param array<string, mixed> $evidence */
    public function decideRelease(?array $variants, array $evidence): void
    {
        if (null !== $variants && ($this->trashed || 'ready' !== $this->status || [] === $variants)) {
            throw new \DomainException('Only verified ready previews can be released.');
        }

        if (null !== $variants && null === $this->releasedProfile && !self::described($this->kind, $this->title, $this->alt)) {
            throw new \DomainException('A medium without a description cannot be released.');
        }
        $profile = null === $variants ? null : ($this->profile() ?? throw new \DomainException('Unknown image profile.'));
        $this->releaseEvidence = self::releaseRecord($this->releaseEvidence, $this->releasedProfile, $profile, $evidence);
        $this->releasedProfile = $profile;
        $this->releasedVariants = $variants;
        ++$this->releaseRevision;
        $this->incrementVersion();
    }

    /**
     * The evidence stored with a release decision, for every writer of one. `published` lists each profile that was
     * ever public and outlives a withdrawal (#2598): such an address moves to the picture that is released later.
     * `replaced` holds the files of former releases that stay readable, and goes with the withdrawal.
     *
     * @param array<string, mixed>|null $previous
     * @param array<string, mixed>      $evidence
     *
     * @return array<string, mixed>
     */
    public static function releaseRecord(?array $previous, ?string $previousProfile, ?string $profile, array $evidence): array
    {
        $replaced = is_array($previous['replaced'] ?? null) ? $previous['replaced'] : [];
        $published = is_array($previous['published'] ?? null) ? $previous['published'] : [];
        // Evidence from before the list names the released file in its grant, not the encoding; both of it count.
        $grant = $previous['grant'] ?? null;
        $file = isset($previous['published']) || !is_array($grant) || 'verified-document-v1' === ($grant['policy'] ?? null) ? null : $grant['sourceHash'] ?? null;
        $former = is_string($file) ? ['v1-' . $file, 'v2-' . $file] : [];
        $record = [
            'decision'  => $evidence,
            'grant'     => null === $profile ? $previous['grant'] ?? null : $evidence,
            'published' => array_values(array_unique(array_filter([...$published, ...$former, $previousProfile, ...array_keys($replaced), $profile], is_string(...)))),
        ];

        if (null !== $profile && [] !== $replaced) {
            $record['replaced'] = $replaced;
        }

        return $record;
    }

    public function incrementVersion(): void
    {
        ++$this->version;
    }

    /** Sets the name of the public address. The caller decides when: a release that shows the name first, or an editor. */
    public function name(string $name): void
    {
        if (!MediaAddress::validName($name)) {
            throw new \InvalidArgumentException('A public media name has lower case letters a to z, digits and single hyphens, at most 80 characters, and is no name Windows reserves.');
        }
        $this->publicName = $name;
    }

    /**
     * Takes the name away. A medium that is not released can be named with its next release; a released one is public under
     * the plain address again, and its former name redirects there.
     */
    public function unname(): void
    {
        $this->publicName = null;
    }

    /** @param array<string, mixed> $evidence Release revocation evidence supplied by the application. */
    public function trash(array $evidence): void
    {
        if ($this->trashed) {
            throw new \DomainException('The media asset is already in the trash.');
        }
        $this->decideRelease(null, $evidence);
        $this->activateStagedReplacement();
        $this->trashed = true;
    }

    public function restore(): void
    {
        if (!$this->trashed) {
            throw new \DomainException('Only a trashed media asset can be restored.');
        }
        $this->trashed = false;
        $this->incrementVersion();
    }

    /** @param list<array{name: string, mime: string, width: int, height: int, bytes: int, checksum: string}> $variants
     * @param array<string, mixed> $evidence */
    public function replaceReleasedVariants(array $variants, array $evidence): void
    {
        $previous = $this->releaseEvidence['replaced'] ?? [];

        if (null !== $this->releasedProfile && $this->releasedProfile !== $this->profile() && null !== $this->releasedVariants) {
            $previous[$this->releasedProfile] = $this->releasedVariants;
        }
        $this->decideRelease($variants, $evidence);
        // Existing public URLs stay readable until the asset is revoked.
        $this->releaseEvidence['replaced'] = $previous;
    }

    public function queueRegeneration(string $generation, int $now, bool $retryFailed = false): void
    {
        $pending = in_array($this->regeneration['status'] ?? null, ['queued', 'processing'], true);

        if ('processing' === $this->status || ($pending && ($this->regeneration['retryAt'] ?? 0) > $now)) {
            throw new \DomainException('Image processing is already pending.');
        }
        $job = ['generation' => $generation, 'status' => 'queued', 'attempts' => 0, 'error' => null, 'retryAt' => $now + 300];

        // A retry resumes the original submission, including the absence of approval on older jobs.
        if ($retryFailed && isset($this->regeneration['replacement']) && ($pending || 'failed' === $this->regeneration['status'] || isset($this->regeneration['staged']))) {
            $job['replacement'] = $this->regeneration['replacement'];
        }
        $this->regeneration = $job;
        $this->incrementVersion();
    }

    public function queueReplacement(string $generation, int $now, string $hash, string $mime, int $bytes): void
    {
        $this->queueRegeneration($generation, $now);
        $job = $this->regeneration ?? throw new \LogicException('Image regeneration was not queued.');
        $job['replacement'] = ['hash' => $hash, 'mime' => $mime, 'bytes' => $bytes, 'releasedProfile' => $this->releasedProfile, 'releaseRevision' => $this->releaseRevision];
        $this->regeneration = $job;
    }

    public function replacementApproved(): bool
    {
        $replacement = $this->regeneration['replacement'] ?? null;

        return !$this->trashed && null !== $this->releasedProfile
            && $this->releasedProfile === ($replacement['releasedProfile'] ?? null)
            && $this->releaseRevision === ($replacement['releaseRevision'] ?? null);
    }

    public function regenerationPending(string $generation): bool
    {
        return $generation === ($this->regeneration['generation'] ?? null) && in_array($this->regeneration['status'] ?? null, ['queued', 'processing'], true);
    }

    public function startRegeneration(string $generation, int $now): bool
    {
        if (!$this->regenerationPending($generation) || null === $this->regeneration || $this->regeneration['attempts'] >= 3) {
            return false;
        }
        $this->regeneration['status'] = 'processing';
        ++$this->regeneration['attempts'];
        $this->regeneration['retryAt'] = $now + 300;
        $this->regeneration['error'] = null;

        return true;
    }

    /**
     * Whether the waiting replacement would publish new bytes of a public medium that has no description (#2598).
     * New bytes need one like a first release; renewed previews of the same bytes keep their release.
     */
    public function replacementLacksDescription(): bool
    {
        $hash = $this->regeneration['replacement']['hash'] ?? $this->hash;

        return $this->replacementApproved() && $hash !== $this->hash && !self::described($this->kind, $this->title, $this->alt);
    }

    /** @param list<array{width: int, height: int, bytes: int}> $variants */
    public function activateRegeneration(string $generation, int $width, int $height, array $variants): void
    {
        if (!$this->regenerationPending($generation) || null === $this->regeneration || [] === $variants) {
            throw new \DomainException('The image generation is no longer current.');
        }
        $job = $this->regeneration;

        if ($this->replacementLacksDescription()) {
            throw new \DomainException('A medium without a description cannot be released.');
        }

        $replacement = $job['replacement'] ?? null;
        // v3.10.0 serves a release only while its hash is still the active source.
        $stage = null !== $replacement && null !== $this->releasedProfile && $replacement['hash'] !== $this->hash && !$this->replacementApproved();
        $target = $stage ? clone $this : $this;

        if (null !== $replacement) {
            $target->hash = $replacement['hash'];
            $target->mime = $replacement['mime'];
            $target->originalBytes = $replacement['bytes'];
        }
        $target->variants = [];

        foreach ($variants as $variant) {
            $target->addVariant($variant['width'], $variant['height'], $variant['bytes'], ImageProfile::CURRENT);
        }

        if ($stage && null !== $replacement) {
            $job['staged'] = ['hash' => $replacement['hash'], 'mime' => $replacement['mime'], 'originalBytes' => $replacement['bytes'], 'width' => $width, 'height' => $height, 'variants' => $target->variants];
        } else {
            [$this->width, $this->height] = [$width, $height];
        }
        $this->markReady();
        $job['status'] = 'succeeded';
        $job['error'] = null;
        $this->regeneration = $job;
        $this->incrementVersion();
    }

    /** Apply only after verification for release, or when the old grant is withdrawn. */
    public function activateStagedReplacement(): void
    {
        if (!isset($this->regeneration['staged'])) {
            return;
        }
        $source = $this->regeneration['staged'];
        $this->hash = $source['hash'];
        $this->mime = $source['mime'];
        $this->originalBytes = $source['originalBytes'];
        $this->width = $source['width'];
        $this->height = $source['height'];
        $this->variants = $source['variants'];
        unset($this->regeneration['staged']);
    }

    public function failRegeneration(string $generation, string $error, bool $retry): bool
    {
        if (!$this->regenerationPending($generation) || null === $this->regeneration) {
            return false;
        }
        $retry = $retry && $this->regeneration['attempts'] < 3;
        $this->regeneration['status'] = $retry ? 'queued' : 'failed';
        $this->regeneration['error'] = $error;
        $this->incrementVersion();

        return $retry;
    }

    public function addVariant(int $width, int $height, int $bytes, string $profile = 'v1'): void
    {
        if (!ImageProfile::valid($profile . '-' . $this->hash, $this->hash)) {
            throw new \DomainException('Unknown image profile.');
        }
        $this->variants[] = [
            'name'   => 'w' . $width,
            'mime'   => 'image/webp',
            'width'  => $width,
            'height' => $height,
            'bytes'  => $bytes,
            // v1 identifies the conversion profile, independently of the asset revision. The stored address has no name.
            'url' => MediaAddress::stored($this->id, $profile . '-' . $this->hash, $width),
        ];
    }

    /** The release keeps its own verified bytes until an explicit decision. */
    public function replaceDocument(string $hash, int $bytes): void
    {
        if ('document' !== $this->kind || 'ready' !== $this->status || $this->trashed) {
            throw new \DomainException('Only a ready document can be replaced.');
        }
        $this->hash = $hash;
        $this->originalBytes = $bytes;
        $this->incrementVersion();
    }

    public function profile(): ?string
    {
        if ('document' === $this->kind) {
            return DocumentProfile::token($this->hash);
        }

        return ImageProfile::fromVariants($this->id, $this->hash, $this->variants);
    }

    public function markReady(): void
    {
        $this->status = 'ready';
        $this->errorCode = null;
    }

    public function markFailed(string $code): void
    {
        if (1 !== preg_match('/^[a-z][a-z0-9_]{0,63}$/D', $code)) {
            throw new \InvalidArgumentException('A translatable media error code is required.');
        }
        $this->status = 'failed';
        $this->errorCode = $code;
        $this->variants = [];
    }

    /**
     * @return array{id: string, kind: string, width: int, height: int, variants: list<array{name: string, mime: string, width: int, height: int, bytes: int, url: string}>, alt: array<string, string>, title: array<string, string>, version: int, key: ?string, status: string, caption: array<string, string>, filename: ?string, originalBytes: ?int, mime: ?string, uploadedAt: ?string, folderId: ?string, formerFolderName: ?string, origin: ?string, releaseState: string, releaseRevision: int, releaseCurrent: bool, regeneration: ?array{status: string, attempts: int, error: ?string, retryAt: int}, publicUrl: ?string, originalUrl: ?string, trashed: bool, error?: array{code: string}}
     */
    public function toItem(): array
    {
        if (isset($this->regeneration['staged'])) {
            $preview = clone $this;
            $preview->activateStagedReplacement();

            return $preview->toItem();
        }
        $profile = $this->profile();
        $publicWidth = $this->releasedVariants[0]['width'] ?? null;
        $item = [
            'id'               => $this->id,
            'kind'             => $this->kind,
            'trashed'          => $this->trashed,
            'width'            => $this->width,
            'height'           => $this->height,
            'variants'         => array_map(fn (array $variant): array => array_replace($variant, ['url' => '/api/admin/media/' . $this->id . '/preview/' . $profile . '/' . $variant['width'] . '.webp']), null === $profile ? [] : $this->variants),
            'releaseState'     => null === $this->releasedProfile ? 'protected' : 'public',
            'releaseRevision'  => $this->releaseRevision,
            'releaseCurrent'   => null !== $profile && $profile === $this->releasedProfile,
            'regeneration'     => null === $this->regeneration ? null : ['status' => $this->regeneration['status'], 'attempts' => $this->regeneration['attempts'], 'error' => $this->regeneration['error'], 'retryAt' => $this->regeneration['retryAt']],
            'publicUrl'        => $this->publicUrl($publicWidth),
            'publicName'       => $this->publicName,
            'originalUrl'      => $this->trashed ? null : '/api/admin/media/' . $this->id . '/original',
            'alt'              => $this->alt,
            'title'            => $this->title,
            'version'          => $this->version,
            'key'              => $this->key,
            'status'           => $this->status,
            'caption'          => $this->caption,
            'filename'         => $this->filename,
            'originalBytes'    => $this->originalBytes,
            'mime'             => $this->mime,
            'uploadedAt'       => $this->uploadedAt?->format(DATE_ATOM),
            'folderId'         => $this->folder?->id,
            'formerFolderName' => $this->formerFolderName,
            'origin'           => $this->origin,
        ];

        if ('failed' === $this->status && null !== $this->errorCode) {
            $item['error'] = ['code' => $this->errorCode];
        }

        return $item;
    }

    private function publicUrl(?int $publicWidth): ?string
    {
        if (null === $this->releasedProfile || 'ready' !== $this->status) {
            return null;
        }

        if ('document' === $this->kind) {
            return MediaAddress::document($this->id, $this->releasedProfile, $this->publicName, $this->mime ?? '');
        }

        return null === $publicWidth ? null : MediaAddress::image($this->id, $this->releasedProfile, $this->publicName, $publicWidth);
    }
}
