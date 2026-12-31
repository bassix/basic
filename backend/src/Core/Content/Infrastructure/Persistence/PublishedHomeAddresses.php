<?php

declare(strict_types=1);

namespace App\Core\Content\Infrastructure\Persistence;

use App\Core\Content\Application\ContentModel;
use App\Core\Content\Application\HomeAddresses;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\SiteLanguages;
use Doctrine\DBAL\ArrayParameterType;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Types\Types;
use Symfony\Component\DependencyInjection\Attribute\Autowire;

/** Two bounded projections: public empty addresses and explicit builtin home entries in any root. */
final readonly class PublishedHomeAddresses implements HomeAddresses
{
    /** @param list<string> $locales */
    public function __construct(
        private Connection $db,
        private ContentModel $model,
        private Clock $clock,
        private PublishedTypes $types,
        private SiteLanguages $languages,
        #[Autowire('%app.locales%')]
        private array $locales,
    ) {
    }

    public function languages(): array
    {
        return $this->locales;
    }

    public function enabled(): array
    {
        return array_values(array_filter($this->locales, $this->languages->allows(...)));
    }

    public function resolve(): ?array
    {
        $detail = $this->detail();

        return null === $detail ? null : array_map(static fn (array $home): string => $home['owner'], $detail);
    }

    public function detail(): ?array
    {
        if ('v4' !== $this->model->value) {
            return null;
        }
        $query = $this->pageQuery(true);
        $homes = [];

        foreach ($this->db->fetchAllAssociative($query['sql'], $query['values'], $query['types']) as $row) {
            if ($this->languages->allows((string) $row['locale'])) {
                $homes[(string) $row['locale']] = ['owner' => 'page', 'page' => (string) $row['id'], 'revision' => (int) $row['state_version']];
            }
        }

        foreach ($this->db->fetchFirstColumn('SELECT e.labels FROM navigation_entry e JOIN tree_node n ON n.id = e.id WHERE e.target_type = ? AND e.target_value IN (?, ?)', ['page', '', 'home'], [Types::STRING, Types::STRING, Types::STRING]) as $raw) {
            $labels = json_decode((string) $raw, true, 4, \JSON_THROW_ON_ERROR);

            foreach ($this->locales as $locale) {
                if ($this->languages->allows($locale) && isset($labels[$locale])) {
                    $homes[$locale] ??= ['owner' => 'builtin', 'page' => null, 'revision' => 0];
                }
            }
        }

        return $homes;
    }

    /** Shared with navigation's single path statement, including its positional bindings.
     * @return array{sql:string,values:list<mixed>,types:list<string|ArrayParameterType>} */
    public function pageQuery(bool $withRevision = false): array
    {
        $now = $this->clock->now()->setTimezone(new \DateTimeZone('UTC'));

        return [
            'sql' => 'SELECT p.id,r.locale,r.path' . ($withRevision ? ',l.version AS state_version' : '') . ' FROM page_path r'
                . ' JOIN page p ON p.id = r.page_id'
                . " JOIN page_language_state l ON l.page_id = p.id AND l.locale = r.locale AND l.state = 'published'"
                . ' JOIN page_snapshot s ON s.id = l.published_snapshot_id AND s.page_id = p.id AND s.locale = l.locale AND s.kind = l.state'
                . " WHERE r.current = TRUE AND r.path_key = ? AND r.path = '' AND p.trashed = FALSE AND " . $this->types->sql()
                . " AND (p.type <> 'post' OR p.published_at <= ?)"
                . ' AND (p.visible_from IS NULL OR p.visible_from <= ?)'
                . ' AND (p.visible_until IS NULL OR p.visible_until > ?) AND r.locale IN (?)',
            'values' => [hash('sha256', ''), $now, $now, $now, $this->locales],
            'types'  => [Types::STRING, Types::DATETIME_IMMUTABLE, Types::DATETIME_IMMUTABLE, Types::DATETIME_IMMUTABLE, ArrayParameterType::STRING],
        ];
    }
}
