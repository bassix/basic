<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure\Persistence;

use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\ModuleSchema;
use App\Core\Shared\Application\ModuleSettings;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Types\Types;
use Symfony\Component\DependencyInjection\Attribute\AutowireServiceClosure;

final class DoctrineModuleSettings implements ModuleSettings, \Symfony\Contracts\Service\ResetInterface
{
    /** @var array<string,array<string,mixed>>|null */
    private ?array $snapshot = null;

    /**
     * @param \Closure(): Clock $clock
     * @param \Closure(): Clock $seedClock
     */
    public function __construct(
        private readonly Connection $db,
        private readonly ModuleSchema $schema,
        #[AutowireServiceClosure(Clock::class)]
        private readonly \Closure $clock,
        #[AutowireServiceClosure('app.settings_seed_clock')]
        private readonly \Closure $seedClock,
    ) {
    }

    public function read(string $module): array
    {
        if ($this->schema->hasLiveSettings($module)) {
            return $this->schema->liveSettings($module)->read();
        }

        return $this->all()[$module];
    }

    public function reset(): void
    {
        $this->snapshot = null;
    }

    public function all(bool $fresh = false): array
    {
        if ($fresh) {
            $this->reset();
        }

        return $this->snapshot ??= $this->load();
    }

    public function save(string $module, array $values, bool $initialize = false): void
    {
        if ($initialize) {
            // An operator may have saved module preferences before the first Site seed.
            $keys = $this->db->fetchFirstColumn('SELECT setting_key FROM module_settings WHERE module = ?', [$module], [Types::STRING]);
            $values = array_diff_key($values, array_flip($keys));
        }
        $this->schema->check($module, $values + $this->read($module));
        $this->reset();
        $this->db->transactional(function () use ($module, $values, $initialize): void {
            $clock = $initialize ? $this->seedClock : $this->clock;
            $now = $clock()->now();

            foreach ($values as $key => $value) {
                $params = [$value, $now, $module, $key];
                $types = [Types::JSON, Types::DATETIME_IMMUTABLE, Types::STRING, Types::STRING];
                $changed = $initialize ? 0 : $this->db->executeStatement(
                    'UPDATE module_settings SET setting_value = ?, updated_at = ?, version = version + 1 WHERE module = ? AND setting_key = ?',
                    $params,
                    $types,
                );

                if (0 === (int) $changed) {
                    $this->db->executeStatement(
                        'INSERT INTO module_settings (setting_value, updated_at, module, setting_key, version) VALUES (?, ?, ?, ?, 1)',
                        $params,
                        $types,
                    );
                }
            }
        });
    }

    /** @return array<string,array<string,mixed>> */
    private function load(): array
    {
        $result = [];

        foreach ($this->schema->fields as $module => $fields) {
            $result[$module] = array_map(static fn (array $rule): mixed => $rule[1], $fields);
        }
        $rows = $this->db->fetchAllAssociative('SELECT module, setting_key, setting_value FROM module_settings');

        foreach ($rows as $row) {
            if (isset($result[$row['module']][$row['setting_key']])) {
                $result[$row['module']][$row['setting_key']] = $this->db->convertToPHPValue($row['setting_value'], Types::JSON);
            }
        }

        return $result;
    }
}
