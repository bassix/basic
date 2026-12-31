<?php

declare(strict_types=1);

namespace App\Core\Identity\Infrastructure\Persistence;

use App\Core\Identity\Application\SignedInDeviceRecord;
use App\Core\Identity\Application\SignedInDevices;
use App\Core\Identity\Domain\SignedInDevice;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\ParameterType;
use Doctrine\ORM\EntityManagerInterface;

/** Portable, indexed device checks and atomic validator rotation; no session payload is stored here. */
final readonly class DoctrineSignedInDevices implements SignedInDevices
{
    public function __construct(private Connection $db, private EntityManagerInterface $em)
    {
    }
    public function add(SignedInDeviceRecord $record): void
    {
        $device = new SignedInDevice(
            $record->id,
            $record->userId,
            $record->label,
            $record->createdAt,
            $record->lastUsedAt,
            $record->expiresAt,
            $record->securityVersion,
            $record->series,
            $record->validatorHash,
            $record->tokenUsedAt,
            $record->rememberUntil,
            $record->previousValidatorHash,
            $record->entry,
        );
        $this->em->persist($device);
        $this->em->flush();
    }
    public function find(string $id, string $userId): ?SignedInDeviceRecord
    {
        $row = $this->db->fetchAssociative('SELECT * FROM remember_device WHERE id = ? AND user_id = ?', [$id, $userId]);

        return false === $row ? null : $this->of($row);
    }
    public function bySeries(string $series): ?SignedInDeviceRecord
    {
        // Only a device of an account in `app_user`: a series of another area is unknown here, so this area never
        // verifies, rotates or answers a replay of a token it did not issue (plan 31, R-31-20, R-31-21).
        $row = $this->db->fetchAssociative('SELECT d.* FROM remember_device d WHERE d.series = ? AND EXISTS (SELECT 1 FROM app_user u WHERE u.id = d.user_id)', [$series]);

        return false === $row ? null : $this->of($row);
    }
    public function forUser(string $userId, int $now, int $page, ?string $current = null): array
    {
        $query = 'SELECT d.* FROM remember_device d INNER JOIN app_user u '
            . 'ON u.id = d.user_id AND u.security_version = d.security_version '
            . 'WHERE d.user_id = ? AND d.expires_at > ? '
            . 'ORDER BY CASE WHEN d.id = ? THEN 0 ELSE 1 END, d.created_at DESC, d.id LIMIT ? OFFSET ?';
        $parameters = [$userId, $now, $current ?? '', SignedInDevices::PAGE_SIZE, ($page - 1) * SignedInDevices::PAGE_SIZE];
        $types = [ParameterType::STRING, ParameterType::INTEGER, ParameterType::STRING, ParameterType::INTEGER, ParameterType::INTEGER];
        $rows = $this->db->fetchAllAssociative($query, $parameters, $types);

        return array_map($this->of(...), $rows);
    }
    public function countFor(string $userId, int $now): int
    {
        return (int) $this->db->fetchOne('SELECT COUNT(*) FROM remember_device d INNER JOIN app_user u ON u.id = d.user_id AND u.security_version = d.security_version WHERE d.user_id = ? AND d.expires_at > ?', [$userId, $now], [ParameterType::STRING, ParameterType::INTEGER]);
    }
    public function prune(string $userId, int $now, int $securityVersion): void
    {
        $this->db->executeStatement('DELETE FROM remember_device WHERE user_id = ? AND (expires_at <= ? OR security_version <> ?)', [$userId, $now, $securityVersion], [ParameterType::STRING, ParameterType::INTEGER, ParameterType::INTEGER]);
    }
    public function rememberedUntil(string $id, int $until): void
    {
        $this->db->update('remember_device', ['remember_until' => $until], ['id' => $id], ['remember_until' => ParameterType::INTEGER]);
    }
    public function touch(string $id, int $now, int $expiresAt): void
    {
        $this->db->executeStatement('UPDATE remember_device SET last_used_at = ?, expires_at = ? WHERE id = ? AND last_used_at <= ?', [$now, $expiresAt, $id, $now - 300], [ParameterType::INTEGER, ParameterType::INTEGER, ParameterType::STRING, ParameterType::INTEGER]);
    }
    public function remember(string $id, string $series, string $hash, int $now, int $expiresAt): void
    {
        $this->db->update('remember_device', ['series' => $series, 'validator_hash' => $hash, 'previous_validator_hash' => null, 'token_used_at' => $now, 'expires_at' => $expiresAt], ['id' => $id], ['token_used_at' => ParameterType::INTEGER, 'expires_at' => ParameterType::INTEGER]);
    }
    public function rotate(string $series, string $oldHash, string $newHash, int $now, int $expiresAt): bool
    {
        return 1 === $this->db->executeStatement('UPDATE remember_device SET previous_validator_hash = validator_hash, validator_hash = ?, token_used_at = ?, last_used_at = ?, expires_at = ? WHERE series = ? AND validator_hash = ?', [$newHash, $now, $now, $expiresAt, $series, $oldHash], [ParameterType::STRING, ParameterType::INTEGER, ParameterType::INTEGER, ParameterType::INTEGER, ParameterType::STRING, ParameterType::STRING]);
    }
    public function remove(string $id, string $userId): void
    {
        $this->db->delete('remember_device', ['id' => $id, 'user_id' => $userId]);
    }
    public function keep(string $id, string $userId, int $from, int $to, int $now, int $expiresAt): bool
    {
        return 1 === $this->db->executeStatement(
            'UPDATE remember_device SET security_version = ?, series = NULL, validator_hash = NULL, previous_validator_hash = NULL, '
            . 'token_used_at = NULL, remember_until = NULL, last_used_at = ?, expires_at = ? WHERE id = ? AND user_id = ? AND security_version = ?',
            [$to, $now, $expiresAt, $id, $userId, $from],
            [ParameterType::INTEGER, ParameterType::INTEGER, ParameterType::INTEGER, ParameterType::STRING, ParameterType::STRING, ParameterType::INTEGER],
        );
    }

    public function removeFor(string $userId, ?string $except = null): void
    {
        if (null === $except) {
            $this->db->delete('remember_device', ['user_id' => $userId]);
        } else {
            $this->db->executeStatement('DELETE FROM remember_device WHERE user_id = ? AND id <> ?', [$userId, $except]);
        }
    }

    public function removeForEntry(string $userId, string $entry): void
    {
        $this->db->delete('remember_device', ['user_id' => $userId, 'entry' => $entry], [
            'user_id' => ParameterType::STRING,
            'entry'   => ParameterType::STRING,
        ]);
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
