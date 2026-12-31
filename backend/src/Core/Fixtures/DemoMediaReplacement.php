<?php

declare(strict_types=1);

namespace App\Core\Fixtures;

use App\Core\Media\Application\MediaAdmin;
use App\Core\Media\Application\MediaUsageProvider;
use App\Core\Media\Domain\MediaAsset;
use App\Core\Shared\Domain\FixtureLoad;
use Doctrine\ORM\EntityManagerInterface;

/** Switch a key only after conversion/release, retaining the former bytes until content no longer uses them. */
final readonly class DemoMediaReplacement
{
    public function __construct(private EntityManagerInterface $entities, private MediaAdmin $admin)
    {
    }

    public function receipt(DemoSet $set, string $assetId): string
    {
        return 'media-' . substr(hash('sha256', $set->receipt . '|' . $assetId), 0, 40);
    }

    public function staged(DemoSet $set, string $hash): ?MediaAsset
    {
        foreach ($this->entities->getRepository(MediaAsset::class)->findBy(['hash' => $hash, 'key' => null, 'trashed' => false]) as $asset) {
            $receipt = $this->entities->find(FixtureLoad::class, $this->receipt($set, $asset->id));

            if ($receipt instanceof FixtureLoad && 'ready' === $asset->status) {
                return $asset;
            }
        }

        return null;
    }

    public function stage(DemoSet $set, string $oldId): void
    {
        $ownership = new V4SetRecords($this->entities->getConnection(), 'mr');
        $ownership->stage($set, [$ownership->key($set, 'm', $oldId) => $oldId]);
    }

    /** @param list<string> $active
     * @param iterable<MediaUsageProvider> $providers */
    public function prune(DemoSet $set, array $active, iterable $providers): void
    {
        $ownership = new V4SetRecords($this->entities->getConnection(), 'mr');
        $retained = [];

        foreach ($ownership->read($set) as $key => $id) {
            $asset = $this->entities->find(MediaAsset::class, $id);

            if (!$asset instanceof MediaAsset || $asset->trashed) {
                continue;
            }

            if (null !== $asset->key || \in_array($asset->id, $active, true)) {
                $retained[$key] = $id;

                continue;
            }

            foreach ($providers as $provider) {
                if ([] !== $provider->usages($asset->id, false)) {
                    $retained[$key] = $id;

                    continue 2;
                }
            }
            $this->admin->change($asset->id, null, $asset->version, action: 'trash');
        }
        $ownership->save($set, $retained);
    }
}
