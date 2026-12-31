<?php

declare(strict_types=1);

namespace App\Core\Media\Infrastructure;

use App\Core\Media\Domain\MediaAsset;
use App\Core\Shared\Application\Clock;

/** The same release decision evidence for library actions and content publication. */
final class MediaReleaseEvidence
{
    /** @param list<array{name: string, mime: string, width: int, height: int, bytes: int, checksum: string}>|null $verified
     * @return array<string, mixed> */
    public static function forAsset(MediaAsset $asset, ?array $verified, string $actor, Clock $clock): array
    {
        return ['schema' => 1, 'policy' => 'verified-' . $asset->kind . '-v1', 'kind' => null === $verified ? 'revoke' : 'release', 'actor' => $actor, 'time' => $clock->now()->format(DATE_ATOM), 'sourceHash' => $asset->hash, 'assetVersion' => $asset->version, 'profileDigest' => hash('sha256', json_encode($verified, JSON_THROW_ON_ERROR)), 'approval' => 'explicit-admin-action'];
    }

    /** @param list<array{name: string, mime: string, width: int, height: int, bytes: int, checksum: string}> $verified
     * @return array<string, mixed> */
    public static function forImage(string $hash, int $version, array $verified, string $actor, Clock $clock, bool $scheduled): array
    {
        return ['schema' => 1, 'policy' => 'verified-image-v1', 'kind' => 'release', 'actor' => $actor, 'time' => $clock->now()->format(DATE_ATOM), 'sourceHash' => $hash, 'assetVersion' => $version, 'profileDigest' => hash('sha256', json_encode($verified, JSON_THROW_ON_ERROR)), 'approval' => $scheduled ? 'scheduled' : 'explicit-admin-action'];
    }
}
