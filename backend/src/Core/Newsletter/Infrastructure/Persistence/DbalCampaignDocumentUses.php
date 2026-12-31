<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Infrastructure\Persistence;

use App\Core\Newsletter\Application\CampaignDocumentUses;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Platforms\PostgreSQLPlatform;
use Doctrine\DBAL\Types\Types;

final readonly class DbalCampaignDocumentUses implements CampaignDocumentUses
{
    public function __construct(private Connection $db)
    {
    }

    public function candidates(string $assetId): iterable
    {
        $content = $this->db->getDatabasePlatform() instanceof PostgreSQLPlatform ? 'CAST(content AS TEXT)' : 'content';

        foreach ($this->db->iterateAssociative('SELECT id, name, content, version FROM newsletter_campaign WHERE LOWER(' . $content . ') LIKE ? ORDER BY id', ['%media:' . strtolower($assetId) . '%'], [Types::STRING]) as $row) {
            yield ['id' => (string) $row['id'], 'name' => (string) $row['name'], 'version' => (int) $row['version'], 'bodies' => array_values(array_column(json_decode((string) $row['content'], true, 16, \JSON_THROW_ON_ERROR), 'body'))];
        }
    }
}
