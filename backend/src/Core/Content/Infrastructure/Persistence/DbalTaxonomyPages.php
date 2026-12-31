<?php

declare(strict_types=1);

namespace App\Core\Content\Infrastructure\Persistence;

use App\Core\Content\Application\ContentModel;
use App\Core\Content\Application\TaxonomyPages;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Doctrine\DBAL\ArrayParameterType;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Types\Types;
use Symfony\Component\Security\Core\Authorization\AuthorizationCheckerInterface;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;

final readonly class DbalTaxonomyPages implements TaxonomyPages
{
    public function __construct(private Connection $db, private ContentModel $model, private Clock $clock, private AuthorizationCheckerInterface $authorization)
    {
    }

    public function enabled(): bool
    {
        return 'v4' === $this->model->value;
    }

    public function counts(string $kind, bool $trashed = false): array
    {
        $result = [];

        foreach ($this->db->fetchAllAssociative('SELECT m.term_id,COUNT(*) AS total FROM ' . $this->table($kind) . ' m JOIN page p ON p.id = m.page_id WHERE p.trashed = ? AND p.type = \'post\' GROUP BY m.term_id', [$trashed], [Types::BOOLEAN]) as $row) {
            $result[(string) $row['term_id']] = (int) $row['total'];
        }

        return $result;
    }

    public function members(string $kind, array $ids): array
    {
        $result = array_fill_keys($ids, []);

        if ([] !== $ids) {
            foreach ($this->db->fetchAllAssociative('SELECT m.term_id,p.id,p.version FROM ' . $this->table($kind) . ' m JOIN page p ON p.id = m.page_id WHERE m.term_id IN (?) ORDER BY m.term_id,p.id', [$ids], [ArrayParameterType::STRING]) as $row) {
                $result[(string) $row['term_id']][(string) $row['id']] = (int) $row['version'];
            }
        }

        return $result;
    }

    public function reassign(string $kind, string $id, ?string $target): void
    {
        $this->db->transactional(function () use ($kind, $id, $target): void {
            $table = $this->table($kind);

            foreach ($this->members($kind, [$id])[$id] as $page => $version) {
                if (!$this->authorization->isGranted('page.publish') && false !== $this->db->fetchOne('SELECT page_id FROM page_language_state WHERE page_id = ? AND state IN (?, ?)', [$page, 'published', 'scheduled'], [Types::STRING, Types::STRING, Types::STRING])) {
                    throw new AccessDeniedException();
                }

                if (1 !== $this->db->executeStatement('UPDATE page SET version = version + 1,updated_at = ? WHERE id = ? AND version = ?', [$this->clock->now()->setTimezone(new \DateTimeZone('UTC')), $page, $version], [Types::DATETIME_IMMUTABLE, Types::STRING, Types::INTEGER])) {
                    throw new Rejected(Rejection::VersionConflict);
                }
                $this->db->delete($table, ['page_id' => $page, 'term_id' => $id]);

                if (null !== $target && false === $this->db->fetchOne('SELECT term_id FROM ' . $table . ' WHERE page_id = ? AND term_id = ?', [$page, $target], [Types::STRING, Types::STRING])) {
                    $this->db->insert($table, ['page_id' => $page, 'term_id' => $target]);
                }
            }
        });
    }

    private function table(string $kind): string
    {
        return match ($kind) {
            'category' => 'page_category',
            'tag'      => 'page_tag',
            default    => throw new \InvalidArgumentException('Unknown taxonomy.'),
        };
    }
}
