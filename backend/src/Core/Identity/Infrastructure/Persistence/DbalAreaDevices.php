<?php

declare(strict_types=1);

namespace App\Core\Identity\Infrastructure\Persistence;

use App\Core\Identity\Application\SignedInDeviceRecord;
use App\Core\Identity\Application\SignedInDevices;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\ParameterType;

/**
 * The signed-in devices of an area whose accounts are not staff accounts (plan 31, section 4.1, R-31-21): the rows of
 * `remember_device` with the entry of that area, whose `user_id` is an id of the area's account table. The entry and
 * the table come from the wiring, so this class names no module. Every statement names the entry, and every read is
 * joined to the account table: a row of the staff area, a row of an account of today in `app_user` or a row whose
 * account is gone is never found, listed, rotated or removed here. Listing and counting show only the rows of the
 * account's current security version, as the staff store does.
 */
final readonly class DbalAreaDevices implements SignedInDevices
{
    private string $own;

    public function __construct(private Connection $db, private string $entry, string $accountTable)
    {
        if (1 !== preg_match('/^[a-z_]+$/D', $accountTable)) {
            throw new \InvalidArgumentException('The account table is a plain table name.');
        }
        $this->own = 'remember_device d INNER JOIN ' . $accountTable . ' a ON a.id = d.user_id';
    }

    public function add(SignedInDeviceRecord $record): void
    {
        if ($this->entry !== $record->entry) {
            throw new \LogicException('This store holds the devices of one entry only.');
        }
        $integer = ParameterType::INTEGER;
        $this->db->insert('remember_device', [
            'id'                      => $record->id,
            'user_id'                 => $record->userId,
            'label'                   => $record->label,
            'entry'                   => $record->entry,
            'created_at'              => $record->createdAt,
            'last_used_at'            => $record->lastUsedAt,
            'expires_at'              => $record->expiresAt,
            'security_version'        => $record->securityVersion,
            'series'                  => $record->series,
            'validator_hash'          => $record->validatorHash,
            'previous_validator_hash' => $record->previousValidatorHash,
            'token_used_at'           => $record->tokenUsedAt,
            'remember_until'          => $record->rememberUntil,
        ], ['created_at' => $integer, 'last_used_at' => $integer, 'expires_at' => $integer, 'security_version' => $integer, 'token_used_at' => $integer, 'remember_until' => $integer]);
    }

    public function find(string $id, string $userId): ?SignedInDeviceRecord
    {
        $row = $this->db->fetchAssociative('SELECT d.* FROM ' . $this->own . ' WHERE d.id = ? AND d.user_id = ? AND d.entry = ?', [$id, $userId, $this->entry]);

        return false === $row ? null : $this->of($row);
    }

    public function bySeries(string $series): ?SignedInDeviceRecord
    {
        $row = $this->db->fetchAssociative('SELECT d.* FROM ' . $this->own . ' WHERE d.series = ? AND d.entry = ?', [$series, $this->entry]);

        return false === $row ? null : $this->of($row);
    }

    public function forUser(string $userId, int $now, int $page, ?string $current = null): array
    {
        $query = 'SELECT d.* FROM ' . $this->own . ' AND a.security_version = d.security_version'
            . ' WHERE d.user_id = ? AND d.entry = ? AND d.expires_at > ?'
            . ' ORDER BY CASE WHEN d.id = ? THEN 0 ELSE 1 END, d.created_at DESC, d.id LIMIT ? OFFSET ?';
        $parameters = [$userId, $this->entry, $now, $current ?? '', SignedInDevices::PAGE_SIZE, ($page - 1) * SignedInDevices::PAGE_SIZE];
        $types = [ParameterType::STRING, ParameterType::STRING, ParameterType::INTEGER, ParameterType::STRING, ParameterType::INTEGER, ParameterType::INTEGER];

        return array_map($this->of(...), $this->db->fetchAllAssociative($query, $parameters, $types));
    }

    public function countFor(string $userId, int $now): int
    {
        return (int) $this->db->fetchOne(
            'SELECT COUNT(*) FROM ' . $this->own . ' AND a.security_version = d.security_version WHERE d.user_id = ? AND d.entry = ? AND d.expires_at > ?',
            [$userId, $this->entry, $now],
            [ParameterType::STRING, ParameterType::STRING, ParameterType::INTEGER],
        );
    }

    public function prune(string $userId, int $now, int $securityVersion): void
    {
        $this->db->executeStatement(
            'DELETE FROM remember_device WHERE user_id = ? AND entry = ? AND (expires_at <= ? OR security_version <> ?)',
            [$userId, $this->entry, $now, $securityVersion],
            [ParameterType::STRING, ParameterType::STRING, ParameterType::INTEGER, ParameterType::INTEGER],
        );
    }

    public function rememberedUntil(string $id, int $until): void
    {
        $this->db->update('remember_device', ['remember_until' => $until], ['id' => $id, 'entry' => $this->entry], ['remember_until' => ParameterType::INTEGER]);
    }

    public function touch(string $id, int $now, int $expiresAt): void
    {
        $this->db->executeStatement(
            'UPDATE remember_device SET last_used_at = ?, expires_at = ? WHERE id = ? AND entry = ? AND last_used_at <= ?',
            [$now, $expiresAt, $id, $this->entry, $now - 300],
            [ParameterType::INTEGER, ParameterType::INTEGER, ParameterType::STRING, ParameterType::STRING, ParameterType::INTEGER],
        );
    }

    public function remember(string $id, string $series, string $hash, int $now, int $expiresAt): void
    {
        $this->db->update(
            'remember_device',
            ['series' => $series, 'validator_hash' => $hash, 'previous_validator_hash' => null, 'token_used_at' => $now, 'expires_at' => $expiresAt],
            ['id' => $id, 'entry' => $this->entry],
            ['token_used_at' => ParameterType::INTEGER, 'expires_at' => ParameterType::INTEGER],
        );
    }

    public function rotate(string $series, string $oldHash, string $newHash, int $now, int $expiresAt): bool
    {
        return 1 === $this->db->executeStatement(
            'UPDATE remember_device SET previous_validator_hash = validator_hash, validator_hash = ?, token_used_at = ?, last_used_at = ?, expires_at = ?'
            . ' WHERE series = ? AND validator_hash = ? AND entry = ?',
            [$newHash, $now, $now, $expiresAt, $series, $oldHash, $this->entry],
            [ParameterType::STRING, ParameterType::INTEGER, ParameterType::INTEGER, ParameterType::INTEGER, ParameterType::STRING, ParameterType::STRING, ParameterType::STRING],
        );
    }

    /** As the staff store keeps a device, for a live row of this area only: the entry and the expiry are part of the comparison. */
    public function keep(string $id, string $userId, int $from, int $to, int $now, int $expiresAt): bool
    {
        $integer = ParameterType::INTEGER;

        return 1 === $this->db->executeStatement(
            'UPDATE remember_device SET security_version = ?, last_used_at = ?, expires_at = ?, series = NULL, validator_hash = NULL,'
            . ' previous_validator_hash = NULL, token_used_at = NULL, remember_until = NULL'
            . ' WHERE id = ? AND user_id = ? AND entry = ? AND security_version = ? AND expires_at > ?',
            [$to, $now, $expiresAt, $id, $userId, $this->entry, $from, $now],
            [$integer, $integer, $integer, ParameterType::STRING, ParameterType::STRING, ParameterType::STRING, $integer, $integer],
        );
    }

    public function remove(string $id, string $userId): void
    {
        $this->db->delete('remember_device', ['id' => $id, 'user_id' => $userId, 'entry' => $this->entry]);
    }

    public function removeFor(string $userId, ?string $except = null): void
    {
        if (null === $except) {
            $this->db->delete('remember_device', ['user_id' => $userId, 'entry' => $this->entry]);
        } else {
            $this->db->executeStatement('DELETE FROM remember_device WHERE user_id = ? AND entry = ? AND id <> ?', [$userId, $this->entry, $except]);
        }
    }

    public function removeForEntry(string $userId, string $entry): void
    {
        if ($this->entry === $entry) {
            $this->removeFor($userId);
        }
    }

    /** @param array<string, mixed> $row */
    private function of(array $row): SignedInDeviceRecord
    {
        return new SignedInDeviceRecord(
            (string) $row['id'],
            (string) $row['user_id'],
            (string) $row['label'],
            (int) $row['created_at'],
            (int) $row['last_used_at'],
            (int) $row['expires_at'],
            (int) $row['security_version'],
            null === $row['series'] ? null : (string) $row['series'],
            null === $row['validator_hash'] ? null : (string) $row['validator_hash'],
            null === $row['token_used_at'] ? null : (int) $row['token_used_at'],
            null === $row['remember_until'] ? null : (int) $row['remember_until'],
            null === $row['previous_validator_hash'] ? null : (string) $row['previous_validator_hash'],
            (string) $row['entry'],
        );
    }
}
