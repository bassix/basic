<?php

declare(strict_types=1);

namespace App\Core\Blog\Infrastructure\Persistence;

use App\Core\Blog\Application\Upgrade\UpgradeLedger;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\ParameterType;
use Doctrine\ORM\EntityManagerInterface;

/** `content_upgrade_item` through DBAL (outside the ORM schema, schema_filter in doctrine.yaml). */
final readonly class DbalUpgradeLedger implements UpgradeLedger
{
    public function __construct(private Connection $connection, private EntityManagerInterface $entities)
    {
    }

    public function contentIds(): array
    {
        return array_map(strval(...), $this->connection->fetchFirstColumn('SELECT id FROM blog_post ORDER BY id'));
    }

    public function items(): array
    {
        $items = [];

        foreach ($this->connection->fetchAllAssociative('SELECT content_id, fingerprint, blocks, states, blocks_digest, states_digest FROM content_upgrade_item') as $row) {
            $items[(string) $row['content_id']] = ['fingerprint' => (string) $row['fingerprint'], 'blocks' => (bool) $row['blocks'], 'states' => (bool) $row['states'], 'blocksDigest' => null === $row['blocks_digest'] ? null : (string) $row['blocks_digest'], 'statesDigest' => null === $row['states_digest'] ? null : (string) $row['states_digest']];
        }

        return $items;
    }

    public function record(string $contentId, string $fingerprint, bool $blocks, bool $states, ?string $blocksDigest, ?string $statesDigest): void
    {
        $this->forget($contentId);
        $this->connection->insert('content_upgrade_item', ['content_id' => $contentId, 'fingerprint' => $fingerprint, 'blocks' => $blocks, 'states' => $states, 'blocks_digest' => $blocksDigest, 'states_digest' => $statesDigest], ['blocks' => ParameterType::BOOLEAN, 'states' => ParameterType::BOOLEAN]);
    }

    public function forget(string $contentId): void
    {
        $this->connection->delete('content_upgrade_item', ['content_id' => $contentId]);
    }

    public function release(): void
    {
        $this->entities->clear();
    }
}
