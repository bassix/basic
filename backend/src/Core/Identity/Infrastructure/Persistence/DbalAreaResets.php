<?php

declare(strict_types=1);

namespace App\Core\Identity\Infrastructure\Persistence;

use App\Core\Identity\Application\Area\AreaLink;
use App\Core\Identity\Application\Area\AreaResets;
use App\Core\Identity\Domain\LinkPurpose;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Types\Types;

/**
 * The password resets of one area in `password_reset_request` (plan 31, R-31-35). As in `DbalAreaLinks` the entry stands
 * in every statement and a link is found only when its account is a row of the area's table, so a link of the staff
 * area or of an account of today is nothing here, whatever its hash. `used_at` ends a link, used or replaced.
 */
final readonly class DbalAreaResets implements AreaResets
{
    private string $select;

    public function __construct(private Connection $db, private string $entry, string $accountTable)
    {
        if (1 !== preg_match('/^[a-z_]+$/D', $accountTable)) {
            throw new \InvalidArgumentException('The account table is a plain table name.');
        }
        $this->select = 'SELECT r.id, r.user_id, r.security_version, r.expires_at, r.used_at, r.token_hash, r.created_at FROM password_reset_request r INNER JOIN ' . $accountTable . ' a ON a.id = r.user_id WHERE r.entry = ?';
    }

    public function replace(string $id, string $accountId, string $tokenHash, int $securityVersion, \DateTimeImmutable $expiresAt, \DateTimeImmutable $now): void
    {
        $this->endAll($accountId, $now);
        $this->db->insert('password_reset_request', [
            'id'               => $id,
            'user_id'          => $accountId,
            'token_hash'       => $tokenHash,
            'expires_at'       => $expiresAt,
            'security_version' => $securityVersion,
            'created_at'       => $now,
            'entry'            => $this->entry,
        ], ['expires_at' => Types::DATETIME_IMMUTABLE, 'security_version' => Types::INTEGER, 'created_at' => Types::DATETIME_IMMUTABLE]);
    }

    public function byHash(string $tokenHash): ?AreaLink
    {
        return $this->of($this->db->fetchAssociative($this->select . ' AND r.token_hash = ?', [$this->entry, $tokenHash]));
    }

    public function byId(string $id): ?AreaLink
    {
        return $this->of($this->db->fetchAssociative($this->select . ' AND r.id = ?', [$this->entry, $id]));
    }

    public function consume(string $id, \DateTimeImmutable $now): bool
    {
        return 1 === $this->db->executeStatement(
            'UPDATE password_reset_request SET used_at = ? WHERE id = ? AND entry = ? AND used_at IS NULL',
            [$now, $id, $this->entry],
            [Types::DATETIME_IMMUTABLE, Types::STRING, Types::STRING],
        );
    }

    public function endAll(string $accountId, \DateTimeImmutable $now): void
    {
        $this->db->executeStatement(
            'UPDATE password_reset_request SET used_at = ? WHERE user_id = ? AND entry = ? AND used_at IS NULL',
            [$now, $accountId, $this->entry],
            [Types::DATETIME_IMMUTABLE, Types::STRING, Types::STRING],
        );
    }

    public function openSince(string $accountId, \DateTimeImmutable $since): bool
    {
        return false !== $this->db->fetchOne(
            'SELECT 1 FROM password_reset_request WHERE user_id = ? AND entry = ? AND used_at IS NULL AND created_at >= ?',
            [$accountId, $this->entry, $since],
            [Types::STRING, Types::STRING, Types::DATETIME_IMMUTABLE],
        );
    }

    /** @param array<string, mixed>|false $row */
    private function of(array|false $row): ?AreaLink
    {
        if (false === $row) {
            return null;
        }
        $expiresAt = $this->db->convertToPHPValue($row['expires_at'], Types::DATETIME_IMMUTABLE);
        $createdAt = $this->db->convertToPHPValue($row['created_at'], Types::DATETIME_IMMUTABLE);

        return new AreaLink(
            (string) $row['id'],
            (string) $row['user_id'],
            LinkPurpose::Reset->value,
            null,
            (int) $row['security_version'],
            $expiresAt instanceof \DateTimeImmutable ? $expiresAt : throw new \LogicException('A link has an expiry.'),
            null === $row['used_at'],
            (string) $row['token_hash'],
            $createdAt instanceof \DateTimeImmutable ? $createdAt : throw new \LogicException('A link has a time it was made.'),
        );
    }
}
