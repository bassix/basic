<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure\Persistence;

use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\ModuleConfirmations;
use App\Core\Shared\Application\ModuleStates;
use App\Core\Shared\Application\ModuleSwitches;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Exception\UniqueConstraintViolationException;
use Doctrine\DBAL\Types\Types;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Contracts\Service\ResetInterface;

/**
 * One query reads every module's stored choice, however many modules a build-out adds; the answer is kept until the
 * request or worker message ends (kernel.reset), so the next one observes an operator's new choice.
 *
 * `updated_at` is the moment of the last switch. Storing the state a module already has moves nothing: a stored choice
 * keeps its row, and a first choice equal to the default gets {@see self::NEVER_SWITCHED}.
 */
final class DoctrineModuleStates implements ModuleConfirmations, ModuleStates, ModuleSwitches, ResetInterface
{
    /** Older than every record, so a reader that takes the later of two dates needs no special case. */
    public const string NEVER_SWITCHED = '1970-01-01 00:00:00';

    /** @var array<string, bool>|null */
    private ?array $stored = null;

    /** @param array<string, array{default: bool, ...}> $definitions */
    public function __construct(
        private readonly Connection $db,
        private readonly Clock $clock,
        #[Autowire('%app.modules%')]
        private readonly array $definitions = [],
    ) {
    }

    public function clearObsoleteConfirmations(bool $legacyRelease = false): void
    {
        // Only after cutover. A failed cleanup must leave the previous release able to serve.
        $this->db->transactional(function () use ($legacyRelease): void {
            foreach ($this->db->fetchFirstColumn('SELECT module_id FROM module_state WHERE fragment_confirmed = TRUE') as $id) {
                if ($legacyRelease || !isset($this->definitions[$id]['fragment'])) {
                    $this->db->update('module_state', ['fragment_confirmed' => false], ['module_id' => $id], ['fragment_confirmed' => Types::BOOLEAN]);
                }
            }
        });
        $this->reset();
    }

    public function active(string $id): ?bool
    {
        $this->stored ??= $this->readAll();

        return $this->stored[$id] ?? null;
    }

    public function save(string $id, bool $active): void
    {
        $stored = $this->active($id);

        if ($stored === $active) {
            return;
        }
        $exists = null !== $stored;
        $switched = $exists || ($this->definitions[$id]['default'] ?? null) !== $active;
        $values = ['active' => $active, 'fragment_confirmed' => $active && isset($this->definitions[$id]['fragment']), 'updated_at' => $switched ? $this->clock->now() : new \DateTimeImmutable(self::NEVER_SWITCHED)];
        $types = ['active' => Types::BOOLEAN, 'fragment_confirmed' => Types::BOOLEAN, 'updated_at' => Types::DATETIME_IMMUTABLE];
        $this->reset();

        if ($exists) {
            $this->db->update('module_state', $values, ['module_id' => $id], $types);

            return;
        }

        try {
            // A savepoint keeps PostgreSQL's surrounding transaction usable when first inserts race.
            $this->db->transactional(fn (): int|string => $this->db->insert('module_state', ['module_id' => $id] + $values, $types));
        } catch (UniqueConstraintViolationException) {
            $this->db->update('module_state', $values, ['module_id' => $id], $types);
        }
    }

    public function lastSwitch(string $id): ?\DateTimeImmutable
    {
        $at = $this->db->fetchOne('SELECT updated_at FROM module_state WHERE module_id = ?', [$id]);

        return false === $at ? null : $this->db->convertToPHPValue($at, Types::DATETIME_IMMUTABLE);
    }

    public function reset(): void
    {
        $this->stored = null;
    }

    /** @return array<string, bool> */
    private function readAll(): array
    {
        $stored = [];
        $rows = $this->db->fetchAllAssociative('SELECT module_id, active, fragment_confirmed FROM module_state');

        foreach ($rows as $row) {
            $id = (string) $row['module_id'];
            // An earlier choice without a fragment cannot confirm one introduced by a later deployment.
            $stored[$id] = (bool) $this->db->convertToPHPValue($row['active'], Types::BOOLEAN)
                && (!isset($this->definitions[$id]['fragment']) || true === $this->db->convertToPHPValue($row['fragment_confirmed'], Types::BOOLEAN));
        }

        return $stored;
    }
}
