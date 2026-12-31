<?php

declare(strict_types=1);

namespace App\Core\Media\Infrastructure;

use App\Core\Shared\Application\Records\CarriedRecords;
use App\Core\Shared\Application\Records\RecordReferences;
use App\Core\Shared\Application\Records\RecordTable;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\ParameterType;
use Symfony\Component\DependencyInjection\Attribute\AsTaggedItem;

/** Media come from the content set and get new ids. The key tells which one a carried newsletter or setting means. */
#[AsTaggedItem(priority: 90)]
final readonly class CarriedMediaKeys implements CarriedRecords
{
    public function __construct(private Connection $db)
    {
    }

    public function tables(): array
    {
        return [new RecordTable('References', 'reference:media', 'id asset_key', source: fn (): iterable => $this->db->iterateAssociative('SELECT id, asset_key FROM media_asset ORDER BY id'), adapt: $this->resolve(...), helper: true)];
    }

    /** @param array<string, bool|int|string|null> $row */
    private function resolve(array $row, RecordReferences $references): null
    {
        $key = (string) $row['asset_key'];
        $id = $this->db->fetchOne('SELECT id FROM media_asset WHERE asset_key = ?', [$key], [ParameterType::STRING]);

        if (\is_string($id)) {
            $references->set(RecordReferences::MEDIA, (string) $row['id'], $id);
            $references->set(RecordReferences::MEDIA_KEY, $key, $key);
        }

        return null;
    }
}
